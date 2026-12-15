-- Staff do not trade: platform admins, hub managers and auditors cannot buy, sell, list,
-- deposit or hold the investor roles, and nobody becomes staff while they still have
-- money or produce on the platform. Withdrawals stay open so nobody is stranded.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


update public.platform_settings set payout_destination_cooldown_hours = 0;  -- destinations usable at once

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');   -- a second admin, for the two-person role approval
select tests.make_user(3, 'hub_manager');
select tests.make_user(4, 'auditor');
select tests.make_user(5);                     -- ordinary investor with nothing on the platform
select tests.make_user(6);                     -- investor with money in the wallet
select tests.make_user(7);                     -- investor with a Mobile Money deposit waiting
select tests.make_user(8);                     -- investor holding produce
select tests.approve_kyc(3);                   -- KYC does not make a staff member a trader
select tests.approve_kyc(5);
select tests.approve_kyc(6);
select tests.approve_kyc(7);
select tests.approve_kyc(8);
select tests.fund(6, 300000);

-- A hub, a commodity and some stock, so there is produce to hold and a trade to refuse.
select tests.act_super();
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(3));
select tests.act_as(1);
select public.publish_price(:'maize'::uuid, 2000, 1800, 1000, true, 'setup');
select tests.act_as(3);
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  200000, 0, 0, null, 'A', null, 1500, 'stock-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot \gset
select tests.act_super();
insert into public.lot_movements
  (lot_id, movement_group, hub_id, commodity_id, owner_kind, owner_id, state, grams, movement_type, reference)
values (:'lot'::uuid, gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
        'investor', tests.uid(8), 'available', 50000, 'opening_balance', 'holding');

select tests.act_as(7);
select public.initiate_momo_deposit(gen_random_uuid(), 5000, 'MTN', '0772000007');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 1. Staff are not investors
-- ---------------------------------------------------------------------
select tests.eq((select count(*) from public.user_roles
                  where user_id in (tests.uid(1), tests.uid(2), tests.uid(3), tests.uid(4))
                    and role in ('investor', 'corporate_investor', 'bulk_buyer'))::int,
                0, 'granting a staff role removes the investor role every account starts with');
select tests.eq((select count(*) from public.user_roles where user_id = tests.uid(5) and role = 'investor')::int,
                1, 'an ordinary investor keeps theirs');

-- ---------------------------------------------------------------------
-- 2. Staff cannot trade
-- ---------------------------------------------------------------------
select tests.raises($$select public._assert_can_trade(tests.uid(1))$$,
  '%Staff accounts cannot trade%', 'an admin cannot trade');
select tests.raises($$select public._assert_can_trade(tests.uid(3))$$,
  '%Staff accounts cannot trade%', 'a hub manager with approved KYC cannot trade');
select tests.raises($$select public._assert_can_trade(tests.uid(4))$$,
  '%Staff accounts cannot trade%', 'an auditor cannot trade');
select public._assert_can_trade(tests.uid(5));   -- an ordinary investor still can: this raises if not

select tests.act_as(1);
select tests.raises(format($$select * from public.create_trade_quote('buy', %L::uuid, %L::uuid, 10000)$$, :'maize', :'hub'),
  '%Staff accounts cannot trade%', 'an admin cannot get a quote to buy produce');
select tests.raises($$select public.submit_bank_deposit(50000, 'REF-STAFF', 'x/y')$$,
  '%cannot trade or fund a wallet%', 'staff cannot start a bank deposit');
select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 5000, 'MTN', '0772000001')$$,
  '%cannot trade or fund a wallet%', 'staff cannot start a Mobile Money deposit');
select tests.act_super();

-- An old investor role on a staff account, from before this rule, does not let them trade.
set local session_replication_role = replica;
insert into public.user_roles (user_id, role) values (tests.uid(3), 'investor');
set local session_replication_role = origin;
select tests.raises($$select public._assert_can_trade(tests.uid(3))$$,
  '%Staff accounts cannot trade%', 'a leftover investor role does not let a staff member trade');
delete from public.user_roles where user_id = tests.uid(3) and role = 'investor';

-- ---------------------------------------------------------------------
-- 3. Staff cannot be given the trading roles
-- ---------------------------------------------------------------------
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(1), 'investor')$$,
  '%Staff cannot be investors or bulk buyers%', 'an admin cannot be made an investor');
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(3), 'corporate_investor')$$,
  '%Staff cannot be investors or bulk buyers%', 'a hub manager cannot be made a corporate investor');
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(4), 'bulk_buyer')$$,
  '%Staff cannot be investors or bulk buyers%', 'an auditor cannot be made a bulk buyer');

-- The same through the real route: one admin asks, the other approves, and it fails there.
select tests.act_as(2);
select public.request_role_change(tests.uid(3), 'bulk_buyer', 'grant', 'wants to buy in bulk') as rb \gset
select tests.act_as(1);
select tests.raises(format($$select public.approve_role_change(%L::uuid, 'ok')$$, :'rb'),
  '%Staff cannot be investors or bulk buyers%', 'approving a trading role for staff is refused');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 4. Nobody becomes staff while they still have something on the platform
-- ---------------------------------------------------------------------
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(6), 'hub_manager')$$,
  '%UGX 300,000 in their wallet%', 'money in the wallet blocks it, and the message says how much');
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(7), 'auditor')$$,
  '%Mobile Money deposit waiting for payment%', 'a deposit in flight blocks it');
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(8), 'platform_admin')$$,
  '%50.0 kg of produce%', 'produce blocks it, and the message says how much');

-- Through the real route, the approving admin is told what is left, and nothing changes.
select tests.act_as(1);
select public.request_role_change(tests.uid(6), 'hub_manager', 'grant', 'to run the Jinja hub') as r6 \gset
select tests.act_as(2);
select tests.raises(format($$select public.approve_role_change(%L::uuid, 'ok')$$, :'r6'),
  '%still have: UGX 300,000 in their wallet%', 'the approving admin is told exactly what the person still has');
select tests.act_super();
select tests.ok(not exists (select 1 from public.user_roles where user_id = tests.uid(6) and role = 'hub_manager'),
  'and the role was not granted');
select tests.ok(exists (select 1 from public.user_roles where user_id = tests.uid(6) and role = 'investor'),
  'and they are still an investor');

-- ---------------------------------------------------------------------
-- 5. A person with nothing on the platform can be made staff, and then cannot trade
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_role_change(tests.uid(5), 'hub_manager', 'grant', 'to run the Masaka hub') as r5 \gset
select tests.act_as(2);
select public.approve_role_change(:'r5'::uuid, 'checked');
select tests.act_super();
select tests.ok(exists (select 1 from public.user_roles where user_id = tests.uid(5) and role = 'hub_manager'),
  'a clean investor can be made a hub manager');
select tests.eq((select count(*) from public.user_roles where user_id = tests.uid(5) and role = 'investor')::int,
  0, 'and the investor role goes with it');
select tests.raises($$select public._assert_can_trade(tests.uid(5))$$,
  '%Staff accounts cannot trade%', 'and they can no longer trade');

-- ---------------------------------------------------------------------
-- 6. Withdrawing stays open, so a staff member who still has money can get out
-- ---------------------------------------------------------------------
set local session_replication_role = replica;
insert into public.user_roles (user_id, role) values (tests.uid(6), 'auditor');
set local session_replication_role = origin;
select tests.act_as(6);
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '0772123456') as dest \gset
select public.request_withdrawal(gen_random_uuid(), 100000, :'dest'::uuid) as w \gset
select tests.act_super();
select tests.ok(:'w' <> '', 'a staff member who still has money can withdraw it');
select tests.eq((select count(*) from public.withdrawal_requests where investor_id = tests.uid(6))::int,
  1, 'and the request is on record');

select tests.ok(tests.ledger_balanced(), 'the ledger still balances');

rollback;
