-- A bulk offer can be fulfilled only once an admin has accepted it.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(4);
insert into public.user_roles (user_id, role) values (tests.uid(4), 'bulk_buyer');

insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'KLA';
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

-- 100 kg of Luba-owned stock at Kampala.
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'out-1')).id as lot_id \gset

select tests.act_as(4);
select public.submit_bulk_offer(gen_random_uuid(), :'maize'::uuid, :'hub'::uuid, 50000, 1500) as offer \gset

select tests.act_as(1);
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'a pending offer cannot be fulfilled');
select public.review_bulk_offer(:'offer'::uuid, 'under_review');
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'an offer under review cannot be fulfilled');
select public.negotiate_bulk_offer(:'offer'::uuid, 50, 1400, 'counter');
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'a negotiating offer cannot be fulfilled');
select tests.eq((select count(*)::int from public.commercial_sales), 0, 'no sale was recorded by the refused attempts');

select public.review_bulk_offer(:'offer'::uuid, 'accepted', 'Agreed');
select public.fulfil_bulk_offer(:'offer'::uuid, :'hub'::uuid);
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'offer'::uuid), 'fulfilled',
  'an accepted offer can be fulfilled');
select tests.eq((select quantity_grams::bigint from public.commercial_sales limit 1), 50000::bigint,
  'the sale is for the negotiated quantity');
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'an offer cannot be fulfilled twice');

rollback;
