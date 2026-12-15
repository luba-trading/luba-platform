-- Three review gaps closed: referral codes are for sign-up, nobody decides their own bulk
-- offer, and a transfer write-off takes two admins who did not handle the stock.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'marketing_agent');
select tests.make_user(2);                                   -- new, KYC pending; claims, then ages
select tests.make_user(3);                                   -- KYC approved
select tests.make_user(4);                                   -- created long ago
select tests.make_user(5, 'hub_manager');                    -- runs both hubs
select tests.make_user(6, 'platform_admin');
select tests.make_user(7, 'platform_admin');
select tests.make_user(8, 'platform_admin');
select tests.make_user(9, 'platform_admin');
select tests.approve_kyc(3);
update public.profiles set created_at = now() - interval '3 days' where id = tests.uid(4);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala'), ('MBR', 'Mbarara');
select id as maize from public.commodities where code = 'MAIZE' \gset
select id as kla from public.hubs where code = 'KLA' \gset
select id as mbr from public.hubs where code = 'MBR' \gset
insert into public.hub_managers (hub_id, user_id) values (:'kla'::uuid, tests.uid(5)), (:'mbr'::uuid, tests.uid(5));

-- ------------------------------------------------ 1. referral codes are for sign-up
select tests.act_as(1);
select public.ensure_my_referral_code() as code \gset

select tests.act_as(2);
select public.claim_referral_code(:'code') as claim2 \gset
select tests.ok(:'claim2' is not null, 'a new account that has not done KYC can claim a code');

select tests.act_as(3);
select tests.raises(format($$select public.claim_referral_code(%L)$$, :'code'), '%only be used when you sign up%',
  'an investor who has already passed KYC cannot be attributed to an agent');
select tests.act_as(4);
select tests.raises(format($$select public.claim_referral_code(%L)$$, :'code'), '%only be used when you sign up%',
  'an account older than two days cannot be attributed to an agent');

select tests.act_super();
update public.profiles set created_at = now() - interval '30 days' where id = tests.uid(2);
select tests.approve_kyc(2);
select tests.act_as(2);
select tests.eq(public.claim_referral_code(:'code'), :'claim2'::uuid, 'an existing attribution is still returned once the account has aged');
select tests.act_super();
select tests.eq((select count(*) from public.investor_referrals)::int, 1, 'only the sign-up claim was recorded');

-- ------------------------------------------------ 2. nobody decides their own bulk offer
-- Since staff cannot be granted the bulk_buyer role, an admin who is also a buyer can only be an
-- account that held both roles before that guard. Insert that role with triggers off to model it.
select tests.act_super();
set local session_replication_role = replica;
insert into public.user_roles (user_id, role) values (tests.uid(6), 'bulk_buyer');
set local session_replication_role = origin;
select tests.act_as(6);
select public.submit_bulk_offer(gen_random_uuid(), :'maize'::uuid, null, 1000000, 1500) as own_offer \gset
select tests.raises(format($$select public.review_bulk_offer(%L, 'accepted', 'fine by me')$$, :'own_offer'), '%your own offer%',
  'an admin who is also a bulk buyer cannot accept their own offer');
select tests.raises(format($$select public.review_bulk_offer(%L, 'under_review')$$, :'own_offer'), '%your own offer%',
  'nor move it along');
select tests.act_as(7);
select public.review_bulk_offer(:'own_offer'::uuid, 'accepted', 'Agreed');
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'own_offer'::uuid), 'accepted',
  'a different admin can decide it');

-- ------------------------------------------------ 3. transfer write-offs take two admins
select tests.act_as(7);
select public.register_farmer(gen_random_uuid(), :'kla'::uuid, 'Farmer F', '0772000001', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'kla'::uuid, :'maize'::uuid, 'outright', 200000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'seed', _payment_term_id => :'fixture_cash_term'::uuid);

-- Transfer A: handled by the hub managers.
select tests.act_as(5);
select (public.request_hub_transfer(gen_random_uuid(), :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 60, 'A', null)).id as ta \gset
select tests.act_as(7);
select public.approve_hub_transfer(:'ta'::uuid);
select tests.act_as(5);
select public.dispatch_hub_transfer(:'ta'::uuid);
select tests.act_as(5);
select public.receive_hub_transfer(:'ta'::uuid, 50000, 'good', 'short');

select tests.act_as(7);
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L, '10 kg missing')$$, :'ta'), '%proposed by one admin%',
  'a write-off cannot be done in one step');
select tests.act_as(5);
select tests.raises(format($$select public.propose_hub_transfer_discrepancy(%L, 'x')$$, :'ta'), '%Only platform admins%', 'a hub manager cannot propose a write-off');
select tests.act_as(7);
select tests.raises(format($$select public.propose_hub_transfer_discrepancy(%L, '  ')$$, :'ta'), '%note is required%', 'a proposal needs a note');
select public.propose_hub_transfer_discrepancy(:'ta'::uuid, '10 kg missing on arrival');
select tests.eq((select discrepancy_proposed_grams from public.hub_transfers where id = :'ta'::uuid), 10000::bigint, 'the proposal records the exact quantity');
select tests.raises(format($$select public.propose_hub_transfer_discrepancy(%L, 'again')$$, :'ta'), '%already proposed%', 'a second proposal is refused');
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L, 'confirm')$$, :'ta'), '%different admin%', 'the proposer cannot confirm their own write-off');
select tests.act_as(5);
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L, 'confirm')$$, :'ta'), '%Only platform admins%', 'a hub manager cannot confirm a write-off');

select tests.act_as(8);
select tests.eq((select count(*)::int from public.list_hub_transfers(null, null, 50)
                  where id = :'ta'::uuid and discrepancy_proposed_by = tests.uid(7) and discrepancy_proposed_grams = 10000), 1,
  'the list shows who proposed the write-off and for how much');
select public.close_hub_transfer_discrepancy(:'ta'::uuid, 'Confirmed: 10 kg short');
select tests.eq((select status::text from public.hub_transfers where id = :'ta'::uuid), 'received', 'a different admin can confirm it');
select tests.eq((select discrepancy_grams from public.hub_transfers where id = :'ta'::uuid), 10000::bigint, 'the write-off is recorded');

-- A proposal can be withdrawn by another admin, then proposed again.
select tests.act_as(5);
select (public.request_hub_transfer(gen_random_uuid(), :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 40, 'B', null)).id as tb \gset
select tests.act_as(7);
select public.approve_hub_transfer(:'tb'::uuid);
select tests.act_as(5);
select public.dispatch_hub_transfer(:'tb'::uuid);
select tests.act_as(5);
select public.receive_hub_transfer(:'tb'::uuid, 30000);
select tests.act_as(7);
select tests.raises(format($$select public.withdraw_hub_transfer_discrepancy(%L)$$, :'tb'), '%No write-off is proposed%', 'nothing to withdraw yet');
select public.propose_hub_transfer_discrepancy(:'tb'::uuid, '10 kg missing');
select tests.act_as(8);
select public.withdraw_hub_transfer_discrepancy(:'tb'::uuid);
select tests.ok((select discrepancy_proposed_by is null from public.hub_transfers where id = :'tb'::uuid), 'another admin can decline a proposal');

-- If the quantity in transit changes after a proposal, the old confirmation is refused.
select tests.act_as(7);
select public.propose_hub_transfer_discrepancy(:'tb'::uuid, '10 kg missing');
select tests.act_as(5);
select public.receive_hub_transfer(:'tb'::uuid, 4000);
select tests.act_as(8);
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L, 'confirm')$$, :'tb'), '%has changed%',
  'a proposal made for 10 kg cannot close the 6 kg that is left');

-- Transfer C: an admin dispatches, another admin receives. Neither may write it off.
select tests.act_as(7);
select (public.request_hub_transfer(gen_random_uuid(), :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 20, 'C', null)).id as tc \gset
select tests.act_as(8);
select public.approve_hub_transfer(:'tc'::uuid);
select tests.act_as(6);
select public.dispatch_hub_transfer(:'tc'::uuid);
select tests.act_as(9);
select public.receive_hub_transfer(:'tc'::uuid, 15000);

select tests.act_as(6);
select tests.raises(format($$select public.propose_hub_transfer_discrepancy(%L, 'short')$$, :'tc'), '%dispatched or received%', 'the admin who dispatched cannot propose a write-off');
select tests.act_as(9);
select tests.raises(format($$select public.propose_hub_transfer_discrepancy(%L, 'short')$$, :'tc'), '%dispatched or received%', 'the admin who received cannot propose a write-off');
select tests.act_as(7);
select public.propose_hub_transfer_discrepancy(:'tc'::uuid, '5 kg short');
select tests.act_as(6);
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L, 'confirm')$$, :'tc'), '%dispatched or received%', 'the admin who dispatched cannot confirm a write-off');
select tests.act_as(9);
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L, 'confirm')$$, :'tc'), '%dispatched or received%', 'the admin who received cannot confirm a write-off');
select tests.act_as(8);
select public.close_hub_transfer_discrepancy(:'tc'::uuid, 'Confirmed: 5 kg short');
select tests.act_super();
select tests.eq((select status::text from public.hub_transfers where id = :'tc'::uuid), 'received', 'an admin who handled none of it can confirm');

select tests.eq((select count(*)::int from public.hub_transfers
                  where id in (:'ta'::uuid, :'tc'::uuid)
                    and dispatched_grams = received_grams + discrepancy_grams), 2,
  'both written-off transfers are fully accounted for');
select tests.eq((select coalesce(sum(grams), 0)::bigint from public.lot_balances
                  where hub_id = :'kla'::uuid and owner_kind = 'luba' and state = 'in_transit'), 6000::bigint,
  'only the 6 kg of the unresolved transfer is still in transit');
select tests.ok(tests.ledger_balanced(), 'the ledger still balances');

rollback;
