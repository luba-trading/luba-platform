-- Money arithmetic on farmer payables. The point of this file is the division:
-- "round half up per kg" is only round-half-up in integer arithmetic, and sum()
-- returns numeric, so an aggregate silently produced a fraction and every payout
-- was a shilling over. These checks pin the exact figures.
begin;
-- Explicit payment terms for delivery fixtures.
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
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Opio Samuel', '0772000002', 'V', 'D') as f2 \gset

-- 100 kg exactly at a round price: the case where a fractional division shows up
-- as one shilling rather than being hidden by rounding.
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  100000, 0, 0, :'f1'::uuid, 'A', null, null, 'pay-1', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot1 \gset
select public.set_farmer_price(:'lot1'::uuid, 2000, (now() at time zone 'Africa/Kampala')::date, 'agreed');
select tests.act_super();

select tests.act_as(2);
select tests.eq(
  (select owed_ugx from public.list_hub_consignment_payables(:'hub'::uuid) where lot_id = :'lot1'::uuid),
  200000::bigint, '100 kg at 2,000/kg is exactly UGX 200,000 — not a shilling more');
select tests.act_super();

select tests.act_as(1);
select tests.eq(
  (select owed_ugx from public.get_farmer_payables() where farmer_id = :'f1'::uuid),
  200000::bigint, 'the farmer total agrees with the per-lot figure');
select tests.act_super();

-- A second lot at an odd price, where rounding genuinely has to happen: 50 kg at
-- 1,333/kg is 66,650 exactly; 33 kg at 1,333/kg is 43,989 (43,989.0 -> 43,989).
select tests.act_as(2);
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  50000, 0, 0, :'f1'::uuid, 'A', null, null, 'pay-2', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot2 \gset
select public.set_farmer_price(:'lot2'::uuid, 1333, (now() at time zone 'Africa/Kampala')::date, 'agreed');
select tests.eq(
  (select owed_ugx from public.list_hub_consignment_payables(:'hub'::uuid) where lot_id = :'lot2'::uuid),
  66650::bigint, '50 kg at 1,333/kg rounds to UGX 66,650');
select tests.act_super();

-- Two lots, two roundings, then summed. Rounding per lot and then adding is the
-- agreement; adding and then rounding could differ by a shilling.
select tests.act_as(1);
select tests.eq(
  (select owed_ugx from public.get_farmer_payables() where farmer_id = :'f1'::uuid),
  266650::bigint, 'the farmer total is the sum of the rounded lots');

-- A holding that was partially sold is valued on what is left.
select tests.act_as(2);
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  40000, 0, 0, :'f2'::uuid, 'A', null, null, 'pay-3', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot3 \gset
select public.set_farmer_price(:'lot3'::uuid, 1001, (now() at time zone 'Africa/Kampala')::date, 'agreed');
select tests.act_super();
insert into public.lot_movements
  (lot_id, movement_group, hub_id, commodity_id, owner_kind, owner_id, state, grams, movement_type, reference)
values (:'lot3'::uuid, gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
        'farmer', :'f2'::uuid, 'available', -10000, 'trade_sell', 'sold-10kg');
select tests.act_as(1);
select tests.eq(
  (select owed_ugx from public.get_farmer_payables() where farmer_id = :'f2'::uuid),
  30030::bigint, '30 kg of the 40 kg remains, so 30,030 is owed, not 40,040');
select tests.eq(
  (select grams_held from public.get_farmer_payables() where farmer_id = :'f2'::uuid),
  30000::bigint, 'and the grams reported are the grams still held');
select tests.act_super();

-- ---------------------------------------------------------------------
-- Another hub's manager sees none of it
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises(
  format('select * from public.list_hub_consignment_payables(%L::uuid)', :'hub'),
  '%only see payables at a hub you manage%', 'a manager at another hub is refused');
select tests.act_super();

-- ---------------------------------------------------------------------
-- No hub id = all hubs, admin only (Admin -> Farmers screen)
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.ok(
  (select count(*) from public.list_hub_consignment_payables()) >= 2,
  'an admin can list consignment payables across all hubs with no argument');
select tests.act_as(3);
select tests.raises(
  'select * from public.list_hub_consignment_payables()',
  '%Only an admin can see payables across all hubs%', 'a hub manager cannot omit the hub id to see every hub');
select tests.act_super();

rollback;
