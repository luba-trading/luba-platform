-- A stocktake cannot be approved once stock has arrived that its snapshot did not include.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3, 'platform_admin');

insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'KLA';
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'out-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot1 \gset

-- Count it exactly right and submit.
select (public.create_stocktake_session(:'hub'::uuid)).id as session \gset
select public.record_stocktake_count(l.id, l.system_grams) from public.stocktake_lines l where l.session_id = :'session'::uuid;
select public.submit_stocktake_session(:'session'::uuid);

-- A second delivery arrives before approval.
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 40000, 0, 0, :'farmer'::uuid, 'B', null, 1000, 'out-2', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot2 \gset

select tests.act_as(3);
select tests.raises(format($$select public.approve_stocktake_session(%L)$$, :'session'), '%arrived at this hub%',
  'approval is refused when new stock arrived after the snapshot');

-- A fresh session covers everything and can be approved.
select tests.act_as(2);
select (public.create_stocktake_session(:'hub'::uuid)).id as session2 \gset
select public.record_stocktake_count(l.id, l.system_grams) from public.stocktake_lines l where l.session_id = :'session2'::uuid;
select public.submit_stocktake_session(:'session2'::uuid);
select tests.act_as(3);
select public.approve_stocktake_session(:'session2'::uuid);
select tests.eq((select status::text from public.stocktake_sessions where id = :'session2'::uuid), 'approved',
  'a stocktake that covers all stock can be approved');

rollback;
