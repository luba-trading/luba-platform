-- Farmer procurement & settlement: outright credit + consignment advance + settlement summary.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3); -- plain investor

insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'KLA';
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

select tests.act_inside(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset

-- Outright delivery (100 kg accepted @ 1000 UGX/kg => 100,000 UGX owed).
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'out-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot_id \gset

-- Record outright credit terms.
select (public.record_outright_credit(:'lot_id'::uuid, (current_date + 14), 'credit terms', 'CREDIT-1')).id as credit_id \gset

select tests.eq(
  (select principal_ugx::bigint from public.farmer_obligations where id = :'credit_id'::uuid),
  100000::bigint,
  'outright credit principal is accepted kg * price'
);
select tests.eq(
  (select status::text from public.farmer_obligations where id = :'credit_id'::uuid),
  'open',
  'outright credit is open'
);

-- Idempotent: same lot returns same obligation.
select tests.eq(
  (public.record_outright_credit(:'lot_id'::uuid, (current_date + 14), 'credit terms', 'CREDIT-1')).id,
  :'credit_id'::uuid,
  'record_outright_credit is idempotent per lot'
);

-- Ledger credited farmer payable.
select tests.act_super();
select tests.ok(
  (select public._account_balance(a.id) from public.money_accounts a where a.account_type = 'farmer_payable' and a.farmer_id = :'farmer'::uuid) >= 100000,
  'farmer payable account credited for outright credit'
);

-- Consignment advance (20,000 UGX).
select tests.act_inside(1);
select (public.record_consignment_advance(
  :'farmer'::uuid, :'hub'::uuid, 20000, null, null, 'mobile_money', 'MTN', '0772000001', null, null, 'ADV-1', 'advance before sale'
)).id as adv_id \gset

select tests.eq((select kind::text from public.farmer_obligations where id = :'adv_id'::uuid), 'consignment_advance', 'advance recorded');
select tests.eq((select status::text from public.farmer_obligations where id = :'adv_id'::uuid), 'open', 'advance starts open');

-- Advance reduced payable balance.
select tests.act_super();
select tests.eq(
  (select public._account_balance(a.id) from public.money_accounts a where a.account_type = 'farmer_payable' and a.farmer_id = :'farmer'::uuid),
  80000::bigint,
  'advance debits farmer payable balance'
);

-- Admin pays part of outright credit.
select tests.act_inside(1);
select public.pay_farmer_obligation(:'credit_id'::uuid, 50000, 'mobile_money', 'MTN', '0772000001', null, null, 'PAY-1', 'partial payment');

select tests.eq((select amount_settled_ugx::bigint from public.farmer_obligations where id = :'credit_id'::uuid), 50000::bigint, 'partial payment recorded');
select tests.eq((select status::text from public.farmer_obligations where id = :'credit_id'::uuid), 'partially_settled', 'obligation partially settled');

-- Settlement summary.
select tests.eq(
  (select outright_credit_outstanding_ugx::bigint from public.get_farmer_settlement_summary(:'farmer'::uuid)),
  50000::bigint,
  'settlement summary shows outstanding outright credit'
);
select tests.eq(
  (select consignment_advance_outstanding_ugx::bigint from public.get_farmer_settlement_summary(:'farmer'::uuid)),
  20000::bigint,
  'settlement summary shows outstanding advance'
);
select tests.eq(
  (select farmer_payable_balance_ugx::bigint from public.get_farmer_settlement_summary(:'farmer'::uuid)),
  30000::bigint,
  'settlement summary shows ledger balance'
);

-- Recover advance.
select public.recover_consignment_advance(:'adv_id'::uuid, null, 'recovered from sale');
select tests.eq((select status::text from public.farmer_obligations where id = :'adv_id'::uuid), 'settled', 'advance recovered');

-- Access control.
select tests.act_inside(3);
select tests.raises(
  format($$select public.record_outright_credit(%L::uuid, null, null, null)$$, :'lot_id'),
  '%manage%',
  'plain investor cannot record outright credit'
);

select tests.act_super();
select tests.ok(tests.ledger_balanced(), 'ledger still balances');

rollback;
