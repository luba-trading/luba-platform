-- Farmer prices: the only route to what a consignment farmer is owed, and the
-- rules that stop it being set silently or for the wrong produce.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset
select id as fixture_consignment_term from public.agreement_term_options where field = 'payment' and arrangement = 'consignment' and label = 'Settlement after sale' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3);                                   -- farmer with a login
select tests.approve_kyc(3);

select tests.act_super();
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala'), ('MBL', 'Mbale');
select id as hub from public.hubs where code = 'KLA' \gset
select id as hub2 from public.hubs where code = 'MBL' \gset
select id as maize from public.commodities \gset
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(2));

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Price Farmer', '0772000444', 'V', 'D') as f \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  80000, 0, 0, :'f'::uuid, 'A', null, null, 'priced-1', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot \gset
select tests.act_super();

-- ---------------------------------------------------------------------
-- 1. The lot cannot be priced any other way
-- ---------------------------------------------------------------------
-- Not at intake (refused), and not by writing the column (append-only). Those
-- two facts together are why this function exists at all.
select tests.raises($$update public.stock_lots set farmer_price_per_kg_ugx = 1500 where true$$,
  '%append-only%', 'a lot cannot be priced by writing to it');

-- ---------------------------------------------------------------------
-- 2. An outright purchase has nothing to agree later
-- ---------------------------------------------------------------------
select tests.act_as(2);
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  20000, 0, 0, :'f'::uuid, 'A', null, 1200, 'outright-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as outlot \gset
select tests.raises(format('select public.set_farmer_price(%L::uuid, 1500)', :'outlot'),
  '%Only consignment%', 'an outright purchase is already paid — there is no price to agree');

-- ---------------------------------------------------------------------
-- 3. Setting, and re-setting with a reason
-- ---------------------------------------------------------------------
select tests.ok(public.set_farmer_price(:'lot'::uuid, 1800,
    (now() at time zone 'Africa/Kampala')::date, 'agreed at intake meeting') > 0,
  'a price can be agreed for a consignment lot');
select tests.act_super();
select tests.eq(
  (select price_per_kg_ugx from public.farmer_lot_prices where lot_id = :'lot'::uuid),
  1800::bigint, 'that is the latest agreed price for the lot');
-- Reading the payables needs a signed-in manager or admin, so do it as one.
select tests.act_as(1);
select tests.eq(
  (select owed_ugx from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  144000::bigint, '80 kg at 1,800/kg is UGX 144,000 owed');
select tests.act_super();

-- A change without a reason is refused: a silent re-price is how disputes start.
select tests.act_as(2);
select tests.raises(format('select public.set_farmer_price(%L::uuid, 1900)', :'lot'),
  '%record why it is being changed%', 're-pricing a lot must say why');

-- With a reason it is accepted, and the earlier price is still on the record.
select public.set_farmer_price(:'lot'::uuid, 1900,
  (now() at time zone 'Africa/Kampala')::date, 'market moved before settlement');
select tests.act_as(1);
select tests.eq(
  (select owed_ugx from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  152000::bigint, 'the payable follows the latest price');
select tests.act_super();
select tests.eq(
  (select count(*) from public.farmer_prices where lot_id = :'lot'::uuid)::int, 2,
  'both versions are kept — the earlier price is not erased');

-- ---------------------------------------------------------------------
-- 4. A price cannot predate the delivery
-- ---------------------------------------------------------------------
select tests.act_as(2);
select tests.raises(format('select public.set_farmer_price(%L::uuid, 1700, %L::date, %L)',
    :'lot', (now() at time zone 'Africa/Kampala')::date - 30, 'trying to back-date'),
  '%before the produce was delivered%',
  'a price cannot be back-dated before the produce existed');

-- ---------------------------------------------------------------------
-- 5. Only the right people, at the right hub
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises(format('select public.set_farmer_price(%L::uuid, 1500)', :'lot'),
  '%Only a hub manager or admin%', 'a farmer cannot set their own price');

select tests.act_super();
select tests.make_user(4, 'hub_manager');
insert into public.hub_managers (hub_id, user_id) values (:'hub2'::uuid, tests.uid(4));
select tests.act_as(4);
select tests.raises(format('select public.set_farmer_price(%L::uuid, 1500)', :'lot'),
  '%your own hub%', 'a manager at another hub cannot price this lot');

select tests.raises(format('select public.set_farmer_price(%L::uuid, 0)', :'lot'),
  '%your own hub%', 'and nothing else gets through either');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 6. The farmer sees the price they were given
-- ---------------------------------------------------------------------
update public.farmers set user_id = tests.uid(3) where id = :'f'::uuid;
select tests.act_as(3);
select tests.eq(
  (select price_per_kg from public.get_my_farmer_deliveries()),
  1900::bigint, 'the farmer sees the price they were given');
select tests.ok(
  (select price_agreed_on from public.get_my_farmer_deliveries()) = (now() at time zone 'Africa/Kampala')::date,
  'and the day it was agreed, which is not the day they delivered');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 7. A price is written by a person, not by a client
-- ---------------------------------------------------------------------
select tests.act_as(2);
select tests.raises(format('insert into public.farmer_prices (lot_id, farmer_id, commodity_id, price_per_kg_ugx, effective_from, agreed_by) values (%L::uuid, %L::uuid, %L::uuid, 100, current_date, %L::uuid)',
    :'lot', :'f', :'maize', tests.uid(2)),
  '%permission denied%', 'a client cannot write a price row directly');
select tests.act_super();

rollback;
