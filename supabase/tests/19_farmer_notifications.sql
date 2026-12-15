-- Telling a farmer their money has moved, and letting them see it themselves.
--
-- Two kinds of farmer, and both matter:
--   * one with a login (a profile, so SMS and email)
--   * one the hub registered, who has no account at all — only a phone number.
-- The second is the common case, and it is the one that used to get nothing.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_consignment_term from public.agreement_term_options where field = 'payment' and arrangement = 'consignment' and label = 'Settlement after sale' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3, 'platform_admin');
select tests.make_user(4);                              -- a farmer with a login
select tests.make_user(5);                              -- somebody unrelated
select tests.approve_kyc(2);
select tests.approve_kyc(4);
-- The farmer with a login needs a number to be texted on; the signup trigger
-- does not create one.
update public.profiles set phone = '256772007001' where id = tests.uid(4);

select tests.act_super();
select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
select tests.act_super();
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(2));

-- One farmer with a login, one registered at the hub with no account.
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Nabirye Sarah', '0772007001', 'V', 'D') as f1 \gset
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Okello John', '0772007002', null, null) as f2 \gset
select tests.act_super();
update public.farmers set user_id = tests.uid(4) where id = :'f1'::uuid;
select tests.act_as(2);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  100000, 0, 0, :'f1'::uuid, 'A', null, null, 'po-1', _payment_term_id => :'fixture_consignment_term'::uuid);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'consignment',
  80000, 0, 0, :'f2'::uuid, 'A', null, null, 'po-2', _payment_term_id => :'fixture_consignment_term'::uuid);
select tests.act_super();

select tests.act_as(1);
select public.set_farmer_price(id, 2000, (now() at time zone 'Africa/Kampala')::date, 'agreed')
  from public.stock_lots where farmer_id = :'f1'::uuid;
select public.set_farmer_price(id, 1500, (now() at time zone 'Africa/Kampala')::date, 'agreed')
  from public.stock_lots where farmer_id = :'f2'::uuid;
select public.buy_out_consignment(id, 100000, null) from public.stock_lots where farmer_id = :'f1'::uuid;
select public.buy_out_consignment(id, 80000, null) from public.stock_lots where farmer_id = :'f2'::uuid;
select tests.act_super();

-- ---------------------------------------------------------------------
-- 1. A farmer with a login is told, once, when the money is sent
-- ---------------------------------------------------------------------
select tests.eq(
  (select count(*) from public.notification_outbox where template = 'farmer_payout_paid')::int, 0,
  'nothing is queued before anything is paid');

select tests.act_as(1);
select public.request_farmer_payout(gen_random_uuid(), :'f1'::uuid, 150000, 'mobile_money',
  'MTN', '0772007001') as p1 \gset
select tests.eq(
  (select count(*) from public.notification_outbox where template like 'farmer_payout%')::int, 0,
  'a request alone does not message the farmer — no money has moved');

select tests.act_as(3);
select public.approve_farmer_payout(:'p1'::uuid, null);
select tests.eq(
  (select count(*) from public.notification_outbox where template like 'farmer_payout%')::int, 0,
  'nor does an approval — the farmer is told when it is actually sent');

select public.complete_farmer_payout(:'p1'::uuid, 'MOMO-778813', null);
select tests.eq(
  (select count(*) from public.notification_outbox
    where template = 'farmer_payout_paid' and recipient_id = tests.uid(4))::int, 2,
  'paying sends one SMS and one email to the farmer with a login');
select tests.eq(
  (select count(*) from public.notification_outbox
    where recipient_id = tests.uid(4) and channel = 'sms' and to_address = '256772007001')::int, 1,
  'the SMS goes to the number on their profile, not to the farmer register');

select tests.eq(
  (select payload->>'amount_ugx' from public.notification_outbox
    where template = 'farmer_payout_paid' and channel = 'sms')::bigint, 150000::bigint,
  'the message carries the amount');
select tests.eq(
  (select payload->>'reference' from public.notification_outbox
    where template = 'farmer_payout_paid' and channel = 'sms'), 'MOMO-778813',
  'and the reference the farmer can quote when it does not arrive');
select tests.ok(
  (select bool_and(payload::text not like '%0772007001%') from public.notification_outbox
    where template like 'farmer_payout%'),
  'no phone number or destination in the payload — the message goes to it, it is not about it');

-- The message is queued once per event, so a retried payment cannot send twice.
select public.complete_farmer_payout(:'p1'::uuid, 'MOMO-778813', null);
select tests.eq(
  (select count(*) from public.notification_outbox where template = 'farmer_payout_paid')::int, 2,
  'recording the same payment again queues nothing');

-- ---------------------------------------------------------------------
-- 2. A farmer with no login is reached by SMS to the register number
-- ---------------------------------------------------------------------
-- 90,000 of the 120,000 owed: the last 30,000 is left for the cancellation below.
select public.request_farmer_payout(gen_random_uuid(), :'f2'::uuid, 90000, 'mobile_money',
  'AIRTEL', '0772007002') as p2 \gset
select tests.act_as(1);
select public.approve_farmer_payout(:'p2'::uuid, null);
select tests.act_as(3);
select public.complete_farmer_payout(:'p2'::uuid, 'AIRTEL-556677', null);

select tests.eq(
  (select count(*) from public.notification_outbox
    where template = 'farmer_payout_paid' and farmer_id = :'f2'::uuid)::int, 1,
  'a farmer with no account gets one message, by SMS');
select tests.eq(
  (select channel::text from public.notification_outbox
    where farmer_id = :'f2'::uuid and template = 'farmer_payout_paid'),
  'sms', 'and it is an SMS, because there is no email address to use');
select tests.eq(
  (select to_address from public.notification_outbox
    where farmer_id = :'f2'::uuid and template = 'farmer_payout_paid'),
  '256772007002', 'addressed to the number the hub registered');

-- An outbox row names one addressee or the other, never both and never neither.
-- As the owner: nobody signed in can insert into the outbox at all, so a client
-- would meet the grant before the constraint.
select tests.act_super();
select tests.raises($$insert into public.notification_outbox
    (recipient_id, farmer_id, channel, to_address, template, idempotency_key)
  values (tests.uid(4), (select id from public.farmers limit 1), 'sms', '256772000000', 'trade_buy', 'x:1')$$,
  '%outbox_one_recipient%', 'a message cannot be addressed to a profile and a farmer at the same time');
select tests.raises($$insert into public.notification_outbox
    (channel, to_address, template, idempotency_key)
  values ('sms', '256772000000', 'trade_buy', 'x:2')$$,
  '%outbox_one_recipient%', 'nor to nobody at all');

-- ---------------------------------------------------------------------
-- 3. A cancellation says so, and why, without inventing a payment
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_farmer_payout(gen_random_uuid(), :'f2'::uuid, 30000, 'bank',
  null, null, 'Stanbic', 'Okello John', '9030012345678') as p3 \gset
select public.cancel_farmer_payout(:'p3'::uuid, 'The account number was wrong');

select tests.eq(
  (select count(*) from public.notification_outbox
    where farmer_id = :'f2'::uuid and template = 'farmer_payout_cancelled')::int, 1,
  'a cancelled payout is explained to the farmer');
select tests.eq(
  (select payload->>'reason' from public.notification_outbox
    where farmer_id = :'f2'::uuid and template = 'farmer_payout_cancelled'),
  'The account number was wrong', 'and the reason the staff gave is carried with it');
select tests.eq(
  (select count(*) from public.notification_outbox
    where farmer_id = :'f2'::uuid and template = 'farmer_payout_paid')::int, 1,
  'cancelling does not also claim money was sent');

-- Updating a note on a payout that has not changed state queues nothing.
select tests.eq(
  (select count(*) from public.notification_outbox
    where farmer_id = :'f2'::uuid and template like 'farmer_payout%')::int, 2,
  'only a change of state produces a message');
select tests.act_super();
update public.farmer_payouts set note = 'called back, will confirm Monday' where id = :'p3'::uuid;
select tests.eq(
  (select count(*) from public.notification_outbox
    where farmer_id = :'f2'::uuid and template like 'farmer_payout%')::int, 2,
  'editing the note sends nothing');

-- ---------------------------------------------------------------------
-- 4. The farmer sees their own record, and nothing else
-- ---------------------------------------------------------------------
select tests.act_as(4);
select tests.eq(
  (select count(*) from public.get_my_farmer_payouts())::int, 1,
  'a farmer with a login sees their own payout');
select tests.eq(
  (select amount_ugx from public.get_my_farmer_payouts())::bigint, 150000::bigint,
  'with the amount actually sent');
select tests.eq(
  (select reference from public.get_my_farmer_payouts()), 'MOMO-778813',
  'and the reference they can quote');
select tests.eq(
  (select owed_ugx from public.get_my_farmer_owed())::bigint, 50000::bigint,
  'and what is still owed after a part payment: 200,000 owed less 150,000 sent');
select tests.eq(
  (select on_its_way_ugx from public.get_my_farmer_owed())::bigint, 0::bigint,
  'nothing is on its way once it has been sent');

-- What they are owed and what is coming are separate numbers, because money that
-- has been approved but not sent is not in their pocket.
select tests.act_as(1);
select public.request_farmer_payout(gen_random_uuid(), :'f1'::uuid, 20000, 'mobile_money',
  'MTN', '0772007001') as p4 \gset
select tests.act_as(4);
select tests.eq(
  (select owed_ugx from public.get_my_farmer_owed())::bigint, 50000::bigint,
  'a request does not change what the farmer is owed');
select tests.eq(
  (select on_its_way_ugx from public.get_my_farmer_owed())::bigint, 20000::bigint,
  'it shows as money on its way instead');

select tests.act_as(5);
select tests.eq((select count(*) from public.get_my_farmer_payouts())::int, 0,
  'somebody who is not a farmer sees no payouts');
select tests.eq((select count(*) from public.get_my_farmer_owed())::int, 0,
  'and is not owed anything');
-- The outbox is readable by staff and auditors, so the table is not off limits;
-- row-level security is what keeps an ordinary investor from seeing anybody's
-- messages.
select tests.eq((select count(*) from public.notification_outbox)::int, 0,
  'and sees no messages in the dispatch log');

rollback;
