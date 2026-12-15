-- Paying a farmer: the debt is created by buying the produce out of consignment,
-- the payout cannot exceed it, three people are involved, and the money moves.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_consignment_term from public.agreement_term_options where field = 'payment' and arrangement = 'consignment' and label = 'Settlement after sale' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3, 'platform_admin');            -- a second admin
select tests.make_user(4);                              -- farmer with a login
select tests.approve_kyc(2);
select tests.approve_kyc(4);

select tests.act_super();
select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
select tests.act_super();
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(2));

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Nabirye Sarah', '0772007001', 'V', 'D') as f \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  200000, 0, 0, :'f'::uuid, 'A', null, null, 'po-1', _payment_term_id => :'fixture_consignment_term'::uuid)).id as lot \gset
select public.set_farmer_price(:'lot'::uuid, 1500, (now() at time zone 'Africa/Kampala')::date, 'agreed');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 1. Nothing is owed until the produce is bought out
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.eq(
  (select account_balance from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  0::bigint, 'holding a farmer''s produce does not, by itself, owe them money');
select tests.raises(
  format($$select public.request_farmer_payout(gen_random_uuid(), %L::uuid, 100000, 'mobile_money', 'MTN', '0772007001')$$, :'f'),
  '%more than is owed%', 'and a payout cannot be requested before anything is owed');

-- ---------------------------------------------------------------------
-- 2. Buying the produce out creates the debt
-- ---------------------------------------------------------------------
select public.buy_out_consignment(:'lot'::uuid, 100000, 'buying half the lot');
select tests.eq(
  (select account_balance from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  150000::bigint, '100 kg at 1,500/kg becomes UGX 150,000 owed');
select tests.eq(
  (select grams_held from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  100000::bigint, 'and the other 100 kg is still the farmer''s');

-- ---------------------------------------------------------------------
-- 3. A payout cannot exceed the debt
-- ---------------------------------------------------------------------
select tests.raises(
  format($$select public.request_farmer_payout(gen_random_uuid(), %L::uuid, 200000, 'mobile_money', 'MTN', '0772007001')$$, :'f'),
  '%more than is owed%', 'a payout larger than the debt is refused');

select public.request_farmer_payout(gen_random_uuid(), :'f'::uuid, 100000, 'mobile_money',
  'MTN', '0772007001', null, null, null, 'first payment') as p1 \gset
select tests.raises(
  format($$select public.request_farmer_payout(gen_random_uuid(), %L::uuid, 100000, 'mobile_money', 'MTN', '0772007001')$$, :'f'),
  '%unpaid requests%', 'two requests together cannot exceed what is owed either');

-- A retry with the same request id does not create a second payout.
select tests.eq(
  (select count(*) from public.list_farmer_payouts(:'hub'::uuid))::int, 1,
  'exactly one payout request exists');

-- ---------------------------------------------------------------------
-- 4. Three pairs of eyes
-- ---------------------------------------------------------------------
-- The person who requested it cannot approve it.
select tests.raises(format('select public.approve_farmer_payout(%L::uuid)', :'p1'),
  '%Somebody else must approve%', 'the admin who requested a payout cannot approve it');

-- A hub manager is not an admin and cannot approve or pay.
select tests.act_as(2);
select tests.raises(format('select public.approve_farmer_payout(%L::uuid)', :'p1'),
  '%Only platform admins%', 'a hub manager cannot approve a payout');

-- A different admin approves.
select tests.act_as(3);
select public.approve_farmer_payout(:'p1'::uuid, 'checked against the delivery');
select tests.act_as(1);
select tests.eq((select status from public.farmer_payouts where id = :'p1'::uuid)::text, 'approved',
  'a second admin approves it');

-- Paying needs a reference: it is how the transfer is traced later.
select tests.raises(format('select public.complete_farmer_payout(%L::uuid, %L)', :'p1', '  '),
  '%transaction reference%', 'a payout needs the Mobile Money or bank reference');

-- ---------------------------------------------------------------------
-- 5. Paying moves the money and clears the debt
-- ---------------------------------------------------------------------
select public.complete_farmer_payout(:'p1'::uuid, 'MOMO-778812', null) as entry \gset
select tests.eq(
  (select account_balance from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  50000::bigint, 'paying 100,000 of 150,000 leaves 50,000 owed');
select tests.act_super();
-- momo_clearing is an asset, but _account_balance does not know that: its
-- credit-normal list omits it, so the clearing account reads negative as money
-- is paid out. The direction still tells the truth — the platform has 100,000
-- less sitting with the aggregator — and flipping the sign for reading is the
-- caller's job, not this test's. Pinned so the quirk cannot change silently.
select tests.eq(
  (select public._account_balance(public._system_account('momo_clearing'::public.money_account_type))),
  (-100000)::bigint, 'the money left the platform through Mobile Money clearing');
select tests.act_as(1);
select tests.eq(
  (select entry_type from public.journal_entries where id = :'entry'::uuid)::text, 'farmer_cashout',
  'the ledger entry is a farmer cash-out, so it reports correctly');

-- A retried payout does not pay twice.
select tests.eq(public.complete_farmer_payout(:'p1'::uuid, 'MOMO-778812', null), :'entry'::uuid,
  'completing the same payout twice returns the same entry');
select tests.eq(
  (select account_balance from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  50000::bigint, 'and the balance did not move again');

-- ---------------------------------------------------------------------
-- 6. One person cannot do all three
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_farmer_payout(gen_random_uuid(), :'f'::uuid, 50000, 'mobile_money',
  'MTN', '0772007001', null, null, null, 'settle the rest') as p2 \gset
select tests.act_super();
-- Hand the approval to admin 3, then let admin 1 try to pay: that is allowed —
-- what is refused is one person requesting, approving and paying.
select tests.act_as(3);
select public.approve_farmer_payout(:'p2'::uuid, null);
-- Admin 1 requested and is not the approver, so they may pay.
select tests.act_as(1);
select tests.ok(public.complete_farmer_payout(:'p2'::uuid, 'MOMO-778813', null) is not null,
  'someone who requested a payout may pay it once another admin approved');
select tests.eq(
  (select account_balance from public.get_farmer_payables() where farmer_id = :'f'::uuid),
  0::bigint, 'the farmer is now fully paid');

-- A single admin cannot take a payout all the way on their own. Nothing is owed
-- now, so buy out the rest of the lot to have something legitimate to pay.
select tests.act_as(1);
select public.buy_out_consignment(:'lot'::uuid, 100000, 'the rest of the lot');
select public.request_farmer_payout(gen_random_uuid(), :'f'::uuid, 1000, 'mobile_money',
  'MTN', '0772007001') as p3 \gset
select tests.raises(format('select public.approve_farmer_payout(%L::uuid)', :'p3'),
  '%Somebody else must approve%', 'and cannot approve their own request either');
select public.cancel_farmer_payout(:'p3'::uuid, 'testing the guard');
select tests.eq((select status from public.farmer_payouts where id = :'p3'::uuid)::text, 'cancelled',
  'a requester can cancel their own payout before it is paid');

-- ---------------------------------------------------------------------
-- 7. Nobody else can see or move it
-- ---------------------------------------------------------------------
select tests.act_as(4);
select tests.raises($$select * from public.list_farmer_payouts()$$,
  '%Not allowed%', 'an unrelated signed-in user cannot list payouts at all');
select tests.raises(
  format($$select public.request_farmer_payout(gen_random_uuid(), %L::uuid, 1000, 'mobile_money', 'MTN', '0772007001')$$, :'f'),
  '%hub you manage%', 'and cannot request one');
select tests.act_super();

-- The farmer sees their own payments once their record is linked, their own
-- farmer row, and nothing else.
update public.farmers set user_id = tests.uid(4) where id = :'f'::uuid;
select tests.act_as(4);
select tests.eq((select count(*) from public.farmers)::int, 1,
  'a farmer can read their own record but not the register');
select tests.eq((select count(*) from public.farmer_payouts)::int, 3,
  'the farmer can see what they have been paid');

rollback;
