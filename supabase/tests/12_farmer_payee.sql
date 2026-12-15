-- Farmer payables: a consignment farmer gets an account without needing a login,
-- the payable reports what is still owed, and nobody can read another farmer's.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset
select id as fixture_consignment_term from public.agreement_term_options where field = 'payment' and arrangement = 'consignment' and label = 'Settlement after sale' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3);                                   -- will be a farmer with a login
select tests.approve_kyc(3);

select tests.act_super();
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala'), ('MBL', 'Mbale');
select id as hub from public.hubs where code = 'KLA' \gset
select id as hub2 from public.hubs where code = 'MBL' \gset
select id as maize from public.commodities \gset
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(2));

-- ---------------------------------------------------------------------
-- 1. A farmer with no login still gets a payable account
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'No Login Farmer', '0772000111', 'V', 'D') as f1 \gset
select tests.act_super();
select tests.eq(
  (select count(*) from public.money_accounts where account_type = 'farmer_payable' and farmer_id = :'f1'::uuid)::int,
  0, 'registering a farmer alone opens no account');

-- The account appears with the first consignment delivery, in the same transaction.
select tests.act_as(2);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  100000, 0, 0, :'f1'::uuid, 'A', null, null, 'cons-1', _payment_term_id => :'fixture_consignment_term'::uuid);
select tests.act_super();
select tests.eq(
  (select count(*) from public.money_accounts where account_type = 'farmer_payable' and farmer_id = :'f1'::uuid)::int,
  1, 'a consignment delivery opens the farmer a payable account');
select tests.ok(
  (select owner_id is null from public.money_accounts where farmer_id = :'f1'::uuid),
  'and that account needs no login to exist');
select tests.eq(
  (select public._account_balance(id) from public.money_accounts where farmer_id = :'f1'::uuid),
  0::bigint, 'delivering produce does not, on its own, owe the farmer any money');

-- A second delivery reuses the same account.
select tests.act_as(2);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  50000, 0, 0, :'f1'::uuid, 'A', null, null, 'cons-2', _payment_term_id => :'fixture_consignment_term'::uuid);
select tests.act_super();
select id as lot2 from public.stock_lots where reference = 'cons-2' \gset

-- The agreed price is recorded afterwards, through the one function that can do
-- it. The lot itself is append-only, so this is the only route.
select tests.act_as(2);
select tests.ok(
  public.set_farmer_price(:'lot2'::uuid, 2500, (now() at time zone 'Africa/Kampala')::date, null) > 0,
  'a hub manager agrees a price for a consignment lot after delivery');
select tests.act_super();
select tests.eq(
  (select count(*) from public.money_accounts where account_type = 'farmer_payable' and farmer_id = :'f1'::uuid)::int,
  1, 'a farmer has exactly one payable account');

-- ---------------------------------------------------------------------
-- 2. An outright purchase creates no payable
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Outright Farmer', '0772000222', 'V', 'D') as f2 \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  20000, 0, 0, :'f2'::uuid, 'A', null, 1500, 'out-1', _payment_term_id => :'fixture_cash_term'::uuid);
select tests.act_super();
select tests.eq(
  (select count(*) from public.money_accounts where account_type = 'farmer_payable' and farmer_id = :'f2'::uuid)::int,
  0,
  'an outright purchase is paid at the door — nothing is owed afterwards');

-- ---------------------------------------------------------------------
-- 3. What the payable reports
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.eq(
  (select grams_held from public.get_farmer_payables() where farmer_id = :'f1'::uuid),
  150000::bigint, 'the payable counts the grams still standing behind it');
select tests.eq(
  (select priced_grams from public.get_farmer_payables() where farmer_id = :'f1'::uuid),
  50000::bigint, 'only the lots with an agreed price can be valued');
select tests.eq(
  (select owed_ugx from public.get_farmer_payables() where farmer_id = :'f1'::uuid),
  125000::bigint, '50 kg agreed at 2,500/kg is UGX 125,000 owed');
select tests.eq(
  (select unpriced_lots from public.get_farmer_payables() where farmer_id = :'f1'::uuid),
  1, 'the lot with no agreed price is reported, not valued at zero');
select tests.ok(
  not exists (select 1 from public.get_farmer_payables() where farmer_id = :'f2'::uuid),
  'a farmer with nothing outstanding is not on the payable list');

-- ---------------------------------------------------------------------
-- 4. Who can see it
-- ---------------------------------------------------------------------
-- The hub manager sees their own hub's farmers.
select tests.act_as(2);
select tests.eq((select count(*) from public.get_farmer_payables() where farmer_id = :'f1'::uuid)::int, 1,
  'a hub manager sees the payables at their hub');

-- A manager at another hub does not.
select tests.act_super();
select tests.make_user(4, 'hub_manager');
insert into public.hub_managers (hub_id, user_id) values (:'hub2'::uuid, tests.uid(4));
select tests.act_as(4);
select tests.eq((select count(*) from public.get_farmer_payables() where farmer_id = :'f1'::uuid)::int, 0,
  'a manager at another hub does not see them here');

-- An investor cannot see payables at all.
select tests.act_as(3);
select tests.raises($$select * from public.get_farmer_payables()$$,
  '%Not allowed%', 'an ordinary user cannot list farmer payables');

-- ---------------------------------------------------------------------
-- 5. A farmer sees their own deliveries, whether or not they have a login
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Linked Farmer', '0772000333', 'V', 'D') as f3 \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  30000, 0, 0, :'f3'::uuid, 'A', null, null, 'cons-3', _payment_term_id => :'fixture_consignment_term'::uuid);
select tests.act_super();
select id as lot3 from public.stock_lots where reference = 'cons-3' \gset
select tests.act_as(2);
select public.set_farmer_price(:'lot3'::uuid, 2000, (now() at time zone 'Africa/Kampala')::date, null);
select tests.act_super();

-- Link the farmer record to user 3's login, the way the hub would for someone
-- who installs the app later.
update public.farmers set user_id = tests.uid(3) where id = :'f3'::uuid;
update public.profiles set phone = '0772000333' where id = tests.uid(3);

select tests.act_as(3);
select tests.eq((select count(*) from public.get_my_farmer_deliveries())::int, 1,
  'a farmer sees their own delivery');
select tests.eq(
  (select held_grams from public.get_my_farmer_deliveries()),
  30000::bigint, 'with the grams still held');
select tests.ok(
  not exists (select 1 from public.get_my_farmer_deliveries() where lot_code like '%cons-1%'),
  'and not another farmer''s');

-- Someone with no farmer record gets an empty list, not an error.
select tests.act_as(1);
select tests.eq((select count(*) from public.get_my_farmer_deliveries())::int, 0,
  'an account with no farmer record simply has no deliveries');

-- ---------------------------------------------------------------------
-- 6. A client cannot open an account or move money
-- ---------------------------------------------------------------------
select tests.act_as(2);
select tests.raises($$insert into public.money_accounts (account_type, name, farmer_id)
  values ('farmer_payable', 'fake', gen_random_uuid())$$,
  '%permission denied%', 'a hub manager cannot open an account by hand');
select tests.act_as(3);
select tests.raises(format('select public._farmer_account(%L::uuid)', :'f1'),
  '%permission denied%', 'the internal account opener is not callable by a client');

rollback;
