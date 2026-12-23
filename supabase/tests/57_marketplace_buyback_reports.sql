-- The marketplace and buy-back reports: what they show and who may read them.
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
select public.request_buyback(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 40000, 980, 'funded') as r1 \gset

select tests.act_as(1);
select (now() at time zone 'Africa/Kampala')::date as today \gset
select tests.eq((select count(*) from public.report_marketplace_trades(:'today', :'today'))::int, 1, 'one completed trade');
select tests.eq((select fee_ugx from public.report_marketplace_trades(:'today', :'today'))::bigint, 600::bigint, 'with its fee');
select tests.eq((select status from public.report_buybacks(:'today', :'today')), 'open', 'the unpriced request shows');

select tests.act_as(3);
select tests.raises(format($$select * from public.report_marketplace_trades(%L, %L)$$, :'today', :'today'),
  '%Only admins and auditors%', 'an investor cannot read trades');
select tests.raises(format($$select * from public.report_buybacks(%L, %L)$$, :'today', :'today'),
  '%Only admins and auditors%', 'an investor cannot read buy-backs');
rollback;
