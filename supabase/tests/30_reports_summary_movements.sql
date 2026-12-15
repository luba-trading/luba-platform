-- New Module 7 reports: stock movements, farmer settlements, executive summary.
-- Read access is admin/auditor only; figures come from the same ledgers as the other reports.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1); select tests.approve_kyc(1);          -- investor
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'auditor');
select tests.make_user(4, 'hub_manager');
select tests.fund(1, 500000);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(4) from public.hubs;
select id as hub from public.hubs \gset
select id as maize from public.commodities \gset

select tests.act_as(2);
select public.publish_price(:'maize'::uuid, 1800, 1500, 1000, true, 'test setup');
select tests.act_as(4);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer F', '0772123456', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'ref1', _payment_term_id => :'fixture_cash_term'::uuid);

-- One trade so revenue/volume exists.
select tests.act_as(1);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000)).id as qb \gset
select public.execute_trade_quote(:'qb'::uuid);

select (now() at time zone 'Africa/Kampala')::date as today \gset

-- Stock movements: admin can read, investor cannot.
select tests.act_as(2);
select tests.ok((select count(*) from public.report_stock_movements(:'today'::date, :'today'::date)) > 0,
  'stock movements report shows delivery/trade movement rows');
select tests.ok((select coalesce(sum(grams_in),0) from public.report_stock_movements(:'today'::date, :'today'::date)) >= 100000,
  'movement report includes the delivered quantity');

select tests.act_as(1);
select tests.raises(format($$select * from public.report_stock_movements(%L::date, %L::date)$$, :'today', :'today'),
  '%Only admins and auditors%', 'an investor cannot read stock movements');

-- Farmer settlements: shows the farmer delivery; admin/auditor only.
select tests.act_as(3);
select tests.eq((select lots_received from public.report_farmer_settlements(:'today'::date, :'today'::date)
                  where farmer_id = :'farmer'::uuid), 1::bigint, 'auditor sees the farmer delivery lot');
select tests.eq((select accepted_grams from public.report_farmer_settlements(:'today'::date, :'today'::date)
                  where farmer_id = :'farmer'::uuid), 100000::bigint, 'accepted grams are reported');
select tests.act_as(1);
select tests.raises(format($$select * from public.report_farmer_settlements(%L::date, %L::date)$$, :'today', :'today'),
  '%Only admins and auditors%', 'an investor cannot read farmer settlements');

-- Executive summary: single row, sensible totals.
select tests.act_as(2);
select tests.eq((select count(*) from public.report_executive_summary(:'today'::date, :'today'::date)), 1::bigint,
  'executive summary returns one row');
select tests.ok((select trades_count from public.report_executive_summary(:'today'::date, :'today'::date)) >= 1,
  'summary includes the executed trade');
select tests.ok((select deposits_approved_ugx from public.report_executive_summary(:'today'::date, :'today'::date)) >= 500000,
  'summary includes the funded deposit');
select tests.ok((select inventory_grams from public.report_executive_summary(:'today'::date, :'today'::date)) >= 100000,
  'summary includes inventory on hand');
select tests.act_as(1);
select tests.raises(format($$select * from public.report_executive_summary(%L::date, %L::date)$$, :'today', :'today'),
  '%Only admins and auditors%', 'an investor cannot read executive summary');

select tests.act_super();
select tests.ok(tests.ledger_balanced(), 'the ledger still balances');

rollback;
