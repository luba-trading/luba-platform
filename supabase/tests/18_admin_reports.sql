-- Reports: admins and auditors can read them, nobody else can; stock columns add up to the
-- total; revenue and volume match what the trades actually charged and moved; the KYC
-- trail shows each decision with who made it; date ranges are checked.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1); select tests.approve_kyc(1);          -- investor
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'auditor');
select tests.make_user(4, 'hub_manager');
select tests.make_user(5);                                       -- second applicant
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

-- Before any trade: all 100 kg is Luba's and available.
select tests.act_as(3);
select tests.eq((select luba_available from public.report_inventory() where commodity_id = :'maize'::uuid), 100000::bigint,
  'an auditor sees Luba''s available stock at the hub');
select tests.eq((select count(*) from public.report_inventory()), 1::bigint, 'one hub and commodity holds stock');

-- A buy of 20 kg and a sell of 5 kg.
select tests.act_as(1);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000)).id as qb \gset
select public.execute_trade_quote(:'qb'::uuid);
select (public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 5000)).id as qs \gset
select public.execute_trade_quote(:'qs'::uuid);

select tests.act_as(2);
select * from public.report_inventory() where commodity_id = :'maize'::uuid \gset inv_
select tests.eq(:'inv_investor_available'::bigint, 15000::bigint, 'the investor holds 15 kg after buying 20 and selling 5');
select tests.eq(:'inv_luba_available'::bigint, 85000::bigint, 'Luba holds the other 85 kg');
select tests.eq(:'inv_total_grams'::bigint, 100000::bigint, 'the hub total is unchanged by trading');
select tests.eq(:'inv_luba_available'::bigint + :'inv_farmer_available'::bigint + :'inv_investor_available'::bigint
              + :'inv_investor_reserved'::bigint + :'inv_other_reserved'::bigint + :'inv_quarantined'::bigint + :'inv_in_transit'::bigint,
  :'inv_total_grams'::bigint, 'the columns add up to the total');

select (now() at time zone 'Africa/Kampala')::date as today \gset
select tests.eq((select sum(revenue_ugx)::bigint from public.report_revenue(:'today'::date, :'today'::date) where source = 'fee_revenue'),
  2000::bigint, 'two trades at UGX 1,000 earned UGX 2,000 in fees');
select tests.eq((select count(*) from public.report_revenue(:'today'::date, :'today'::date) where entry_type in ('trade_buy', 'trade_sell')),
  2::bigint, 'revenue is split by what caused it');
select tests.eq((select count(*) from public.report_revenue(:'today'::date + 1, :'today'::date + 5)), 0::bigint,
  'a range with no activity is empty');

select tests.eq((select trades from public.report_trade_volume(:'today'::date, :'today'::date) where side = 'buy'), 1::bigint, 'one buy was executed');
select tests.eq((select grams from public.report_trade_volume(:'today'::date, :'today'::date) where side = 'buy'), 20000::bigint, 'the buy moved 20 kg');
select tests.eq((select gross_ugx from public.report_trade_volume(:'today'::date, :'today'::date) where side = 'sell'), 7500::bigint,
  'the sell was worth UGX 7,500 before the fee');
select tests.eq((select sum(fee_ugx)::bigint from public.report_trade_volume(:'today'::date, :'today'::date)), 2000::bigint, 'volume fees match revenue');

-- KYC trail: one approved and one rejected submission, each with its reviewer.
select tests.act_super();
insert into public.kyc_submissions (investor_id, full_legal_name, date_of_birth, nin, physical_address, next_of_kin_name, next_of_kin_phone)
values (tests.uid(5), 'Applicant Five', '1990-01-01', 'CM900000000000', 'Plot 1, Kampala', 'Next Kin', '0772000000');
insert into public.kyc_submissions (investor_id, full_legal_name, date_of_birth, nin, physical_address, next_of_kin_name, next_of_kin_phone)
values (tests.uid(1), 'Test User One', '1985-05-05', 'CM850000000000', 'Plot 2, Kampala', 'Next Kin', '0772000001');
select tests.act_as(2);
select id as sub_a from public.kyc_submissions where investor_id = tests.uid(5) \gset
select id as sub_b from public.kyc_submissions where investor_id = tests.uid(1) \gset
select public.review_kyc(:'sub_a'::uuid, false, 'Photo is unreadable', null);
select public.review_kyc(:'sub_b'::uuid, true, null, 'NIRA-123');
select tests.eq((select count(*) from public.report_kyc_audit(:'today'::date, :'today'::date)), 2::bigint, 'both submissions appear in the trail');
select tests.eq((select status from public.report_kyc_audit(:'today'::date, :'today'::date) where submission_id = :'sub_a'::uuid), 'rejected', 'a rejection is shown');
select tests.eq((select review_note from public.report_kyc_audit(:'today'::date, :'today'::date) where submission_id = :'sub_a'::uuid),
  'Photo is unreadable', 'with the reason given');
select tests.eq((select reviewer_name from public.report_kyc_audit(:'today'::date, :'today'::date) where submission_id = :'sub_b'::uuid),
  'Test User 2', 'and who decided it');
select tests.eq((select nira_verification_id from public.report_kyc_audit(:'today'::date, :'today'::date) where submission_id = :'sub_b'::uuid),
  'NIRA-123', 'the identity-check reference is kept');

-- Who may read, and range checks.
select tests.act_as(1);
select tests.raises($$select * from public.report_inventory()$$, '%Only admins and auditors%', 'an investor cannot read the inventory report');
select tests.raises(format($$select * from public.report_revenue(%L::date, %L::date)$$, :'today', :'today'), '%Only admins and auditors%', 'an investor cannot read revenue');
select tests.raises(format($$select * from public.report_kyc_audit(%L::date, %L::date)$$, :'today', :'today'), '%Only admins and auditors%', 'an investor cannot read the KYC trail');
select tests.act_as(4);
select tests.raises($$select * from public.report_inventory()$$, '%Only admins and auditors%', 'a hub manager cannot read the all-hubs report');
select tests.act_as(3);
select tests.ok((select count(*) from public.report_revenue(:'today'::date, :'today'::date)) > 0, 'an auditor can read revenue');
select tests.raises(format($$select * from public.report_revenue(%L::date, %L::date)$$, :'today'::date + 1, :'today'::date),
  '%start date%', 'an end date before the start date is refused');
select tests.raises(format($$select * from public.report_trade_volume(%L::date, %L::date)$$, :'today'::date - 400, :'today'::date),
  '%at most one year%', 'a range over a year is refused');
select tests.act_super();

select tests.ok(tests.ledger_balanced(), 'the ledger still balances');

rollback;
