begin;
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset

select tests.make_user(1, 'platform_admin');
select tests.make_user(2);   -- seller
select tests.make_user(3);   -- buyer
select tests.approve_kyc(2);
select tests.approve_kyc(3);
select tests.fund(2, 5000000);
select tests.fund(3, 5000000);

select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
select public.publish_price(:'maize'::uuid, 1050, 1000, null, null);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  2000000, 0, 0, null, 'A', null, null, 'po-1', _payment_term_id => :'fixture_cash_term'::uuid);

select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 200000)).id as q1 \gset
select public.execute_trade_quote(:'q1'::uuid);
select tests.act_as(3);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q3 \gset
select public.execute_trade_quote(:'q3'::uuid);

select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 100000, 1200) as l1 \gset

select tests.act_as(3);
select public.make_listing_offer(:'l1'::uuid, 50000, 1200) as o1 \gset
select tests.act_as(2);
select public.accept_listing_offer(:'o1'::uuid);
select tests.act_super();
select tests.make_user(9, 'platform_admin');
select tests.act_super();
select public._account_balance(public._wallet_account(tests.uid(2))) as seller0 \gset
select public._account_balance(public._wallet_account(tests.uid(3))) as buyer0 \gset
select coalesce(sum(grams),0) as held0 from public.lot_balances where owner_id = tests.uid(3) and state = 'available' \gset
select tests.act_as(1);
select public.request_reversal('marketplace_fee', :'o1'::uuid, 'charged in error', 100) as f \gset
select tests.raises(format($$select public.review_reversal(%L, true)$$, :'f'), '%different admin%', 'not your own');
select tests.raises(format($$select public.request_reversal('marketplace_fee', %L, 'x', 10000)$$, :'o1'), '%not yet refunded%', 'never above the fee');
select tests.act_as(9);
select public.review_reversal(:'f'::uuid, true);
select public.request_reversal('marketplace_trade', :'o1'::uuid, 'wrong buyer') as t \gset
select tests.act_as(1);
select public.review_reversal(:'t'::uuid, true);
select tests.act_super();
select tests.eq((select public._account_balance(public._wallet_account(tests.uid(2))))::bigint, (:seller0 - 60000)::bigint, 'seller repays what they received');
select tests.eq((select public._account_balance(public._wallet_account(tests.uid(3))))::bigint, (:buyer0 + 60600)::bigint, 'buyer gets everything back, once');
select tests.eq((select coalesce(sum(grams),0)::bigint from public.lot_balances where owner_id = tests.uid(3) and state = 'available'), (:held0 - 50000)::bigint, 'the produce left the buyer');
select tests.ok(tests.ledger_balanced(), 'ledger balances');
-- A buy-back fee goes back to the investor who paid it.
select tests.act_as(2);
select public.request_buyback(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 40000, 980, 'funded') as r1 \gset
select tests.act_super();
update public.platform_settings set buyback_fee_bps = 100;
-- Give Luba cash to pay with.
with e as (
  insert into public.journal_entries (entry_type, reference, idempotency_key, memo)
  values ('adjustment', 'FUND', 'test-fund-luba', 'test') returning id)
insert into public.journal_lines (entry_id, account_id, debit, credit)
select e.id, v.a, v.d, v.c from e,
  (values (public._system_account('momo_clearing'), 0, 1000000),
          (public._system_account('platform_trading'), 1000000, 0)) as v(a, d, c);
select tests.act_as(1);
select public.quote_buyback(:'r1'::uuid, 40000, 960, false, 7) as m \gset
select tests.act_as(2);
select public.accept_buyback(:'m'::uuid);
select tests.act_as(1);
select public.settle_buyback(:'m'::uuid);
select public.request_reversal('buyback_fee', :'m'::uuid, 'waived', 100) as b \gset
select tests.act_as(9);
select public.review_reversal(:'b'::uuid, true);
select tests.eq((select fee_refunded_ugx from public.list_reversible_transactions() where target_id = :'m'::uuid)::bigint, 100::bigint, 'buy-back fee refunded');
select tests.act_super();
select tests.ok(tests.ledger_balanced(), 'ledger still balances');
select tests.eq((select count(distinct template)::int from public.notification_outbox
  where idempotency_key like 'reversal:%'), 2, 'refunds and reversals are announced');
rollback;
