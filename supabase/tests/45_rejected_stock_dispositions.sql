-- What becomes of stock rejected out of quarantine.
begin;
select id as fixture_consignment_term from public.agreement_term_options where field = 'payment' and arrangement = 'consignment' and label = 'Settlement after sale' \gset

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3, 'hub_manager');          -- manages the other hub

select tests.act_super();
select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala'), ('MBL', 'Mbale');
select id as hub from public.hubs where code = 'KLA' \gset
select id as hub2 from public.hubs where code = 'MBL' \gset
select id as maize from public.commodities \gset
select tests.act_super();
insert into public.hub_managers (hub_id, user_id) values
  (:'hub'::uuid, tests.uid(2)), (:'hub2'::uuid, tests.uid(3));

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Achieng Betty', '0772000001', 'V', 'D') as f1 \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  0, 100000, 0, :'f1'::uuid, 'A', null, null, 'r-1', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot1 \gset

select tests.act_as(1);
select public.resolve_quarantine(gen_random_uuid(), :'lot1'::uuid, 100000, false, 'aflatoxin positive');

select tests.eq((select outstanding_grams from public.list_rejected_stock() where lot_id = :'lot1'::uuid),
  100000::bigint, 'a rejection made before any outcome is recorded shows as fully outstanding');

-- Held pending dispute is a status, not an outcome.
select public.record_rejected_disposition(gen_random_uuid(), :'lot1'::uuid, 'held_pending_dispute', 100000, 'farmer disputes the test');
select tests.eq((select outstanding_grams from public.list_rejected_stock() where lot_id = :'lot1'::uuid),
  100000::bigint, 'holding for dispute does not reduce what is outstanding');
select tests.ok((select is_held from public.list_rejected_stock() where lot_id = :'lot1'::uuid), 'and the lot is flagged as held');

-- Retry with the same request id records once.
select gen_random_uuid() as req \gset
select public.record_rejected_disposition(:'req'::uuid, :'lot1'::uuid, 'returned_to_farmer', 40000, 'collected by farmer');
select public.record_rejected_disposition(:'req'::uuid, :'lot1'::uuid, 'returned_to_farmer', 40000, 'collected by farmer');
select tests.eq((select outstanding_grams from public.list_rejected_stock() where lot_id = :'lot1'::uuid),
  60000::bigint, 'a double tap records the return once');
select tests.ok(not (select is_held from public.list_rejected_stock() where lot_id = :'lot1'::uuid), 'a later outcome ends the held status');

select tests.raises(
  format('select public.record_rejected_disposition(gen_random_uuid(), %L::uuid, ''disposed'', 70000, ''x'')', :'lot1'),
  '%Only 60 kg%', 'cannot settle more than is outstanding');
select tests.raises(
  format('select public.record_rejected_disposition(gen_random_uuid(), %L::uuid, ''disposed'', 10000, '' '')', :'lot1'),
  '%Record a note%', 'an outcome needs a note');

select public.record_rejected_disposition(gen_random_uuid(), :'lot1'::uuid, 'disposed', 50000, 'destroyed on site');
select public.record_rejected_disposition(gen_random_uuid(), :'lot1'::uuid, 'salvage_sold', 10000, 'sold as feed');
select tests.eq((select count(*) from public.list_rejected_stock()), 0::bigint, 'once every kilogram has an outcome the lot leaves the list');
select tests.eq((select count(*) from public.list_rejected_dispositions()), 5::bigint, 'and all five records remain');

-- Only admins record; only the right hub's manager reads.
select tests.act_as(2);
select tests.raises(
  format('select public.record_rejected_disposition(gen_random_uuid(), %L::uuid, ''disposed'', 1000, ''x'')', :'lot1'),
  '%Only platform admins%', 'a hub manager cannot record an outcome');
select tests.eq((select count(*) from public.list_rejected_dispositions(:'hub'::uuid)), 5::bigint, 'but can read their hub''s record');
select tests.act_as(3);
select tests.eq((select count(*) from public.list_rejected_dispositions()), 0::bigint, 'another hub''s manager sees none of it');

-- Append-only.
select tests.act_super();
select tests.raises('delete from public.rejected_stock_dispositions', '%', 'outcomes cannot be deleted');

rollback;
