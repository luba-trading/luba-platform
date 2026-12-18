-- Releasing or rejecting quarantined stock leaves a readable trail.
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
  0, 100000, 0, :'f1'::uuid, 'A', null, null, 'q-1', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot1 \gset

select tests.act_as(1);
select public.resolve_quarantine(gen_random_uuid(), :'lot1'::uuid, 30000, true,  'moisture ok on retest');
select public.resolve_quarantine(gen_random_uuid(), :'lot1'::uuid, 70000, false, 'aflatoxin positive');

select tests.eq(
  (select count(*) from public.list_quarantine_decisions()), 2::bigint,
  'a release and a rejection are two decisions, one row each (a release writes two ledger rows)');
select tests.eq(
  (select grams from public.list_quarantine_decisions() where decision = 'rejected'), 70000::bigint,
  'the rejected quantity is reported as a positive number of grams');
select tests.eq(
  (select note from public.list_quarantine_decisions() where decision = 'rejected'), 'aflatoxin positive',
  'the reason for the rejection is kept');
select tests.eq(
  (select grams from public.list_quarantine_decisions() where decision = 'released'), 30000::bigint,
  'the released quantity is the 30 kg, not doubled');

-- The hub's own manager sees it; another hub's manager sees nothing.
select tests.act_as(2);
select tests.eq((select count(*) from public.list_quarantine_decisions(:'hub'::uuid)), 2::bigint,
  'the hub manager can read the decisions at their hub');
select tests.act_as(3);
select tests.eq((select count(*) from public.list_quarantine_decisions()), 0::bigint,
  'a manager at another hub sees no decisions from this hub');
select tests.act_super();

rollback;
