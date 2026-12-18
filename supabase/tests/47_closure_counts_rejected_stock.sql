-- A hub cannot be closed while rejected stock is still waiting for an outcome.
begin;
select id as fixture_consignment_term from public.agreement_term_options where field = 'payment' and arrangement = 'consignment' and label = 'Settlement after sale' \gset

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');

select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala'), ('MBL', 'Mbale');
select id as hub from public.hubs where code = 'KLA' \gset
select id as hub2 from public.hubs where code = 'MBL' \gset
select id as maize from public.commodities \gset
select tests.act_super();
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(2));

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Achieng Betty', '0772000001', 'V', 'D') as f1 \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  0, 100000, 0, :'f1'::uuid, 'A', null, null, 'r-1', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot1 \gset

select tests.act_as(1);
select tests.eq((select count(*) from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int, 0,
  'nothing is rejected yet, so nothing is listed');

select public.resolve_quarantine(gen_random_uuid(), :'lot1'::uuid, 100000, false, 'aflatoxin positive');
select tests.eq((select count from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int, 1,
  'a rejected lot with no outcome blocks closing its hub');
select tests.eq((select count(*) from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Stock balances (any owner or state)')::int, 0,
  'and the stock-balance check does not see it, which is why the separate row is needed');
select tests.eq((select count(*) from public.hub_deactivation_blockers(:'hub2'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int, 0,
  'another hub is not affected');
select tests.eq((select count(*) from public.list_rejected_stock(:'hub'::uuid))::int,
  (select count from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int,
  'the blocker and the Rejected stock screen agree on what is outstanding');

select public.record_rejected_disposition(gen_random_uuid(), :'lot1'::uuid, 'held_pending_dispute', 100000, 'farmer disputes the test');
select tests.eq((select count from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int, 1,
  'holding it for a dispute is not an outcome, so it still blocks');

select public.record_rejected_disposition(gen_random_uuid(), :'lot1'::uuid, 'returned_to_farmer', 40000, 'collected');
select tests.eq((select count from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int, 1,
  'a partial outcome still blocks');

select public.record_rejected_disposition(gen_random_uuid(), :'lot1'::uuid, 'disposed', 60000, 'destroyed on site');
select tests.eq((select count(*) from public.hub_deactivation_blockers(:'hub'::uuid) where blocker = 'Rejected stock awaiting an outcome')::int, 0,
  'once every kilogram has an outcome the blocker clears');

rollback;
