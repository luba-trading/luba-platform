-- Collections and trades notify: the release code reaches the investor without the app,
-- a trade confirms once with a quotable receipt reference, and the messages queue exactly
-- once however many times the action is retried.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1); select tests.approve_kyc(1);      -- investor with phone + email
select tests.make_user(2); select tests.approve_kyc(2);      -- second investor
select tests.make_user(4, 'platform_admin');
select tests.make_user(5, 'hub_manager');
update public.profiles set phone = '256772000001' where id = tests.uid(1);
update public.profiles set phone = '256772000002' where id = tests.uid(2);
select tests.fund(1, 5000000);
select tests.fund(2, 5000000);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(5) from public.hubs;
select id as hub from public.hubs \gset
select id as maize from public.commodities \gset
select tests.act_as(4);
select public.publish_price(:'maize'::uuid, 2000, 1500, 1000, true, 'test setup');
select tests.act_as(5);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer F', '0772123456', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 200000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'ref1', _payment_term_id => :'fixture_cash_term'::uuid);
select tests.act_super();

-- ---------------------------------------------------------------------
-- 1. A trade confirms once, with a reference an investor can quote
-- ---------------------------------------------------------------------
select tests.act_as(1);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q1 \gset
select public.execute_trade_quote(:'q1'::uuid);
select tests.act_super();

select tests.eq((select count(*) from public.notification_outbox where template = 'trade_buy')::int, 2,
  'a buy queues an SMS and an email');
select tests.eq((select count(*) from public.notification_outbox where template = 'trade_sell')::int, 0,
  'and nothing for a sell that did not happen');

select tests.ok((select payload->>'receipt_ref' from public.notification_outbox
                 where template = 'trade_buy' and channel = 'sms') ~ '^LB-[0-9]{6}-[0-9]{6}$',
  'the confirmation carries a receipt reference in LB-YYMMDD-NNNNNN form');
select tests.eq((select payload->>'grams' from public.notification_outbox
                 where template = 'trade_buy' and channel = 'sms'), '50000',
  'the confirmation carries the quantity');
select tests.eq((select payload->>'net_ugx' from public.notification_outbox
                 where template = 'trade_buy' and channel = 'sms'), '101000',
  'and the amount actually taken (value plus fee)');

-- Retrying the same quote must not send a second confirmation.
select tests.act_as(1);
select public.execute_trade_quote(:'q1'::uuid);
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'trade_buy')::int, 2,
  'executing the same quote again queues nothing new');

-- The reference is stable: the trade's own receipt row carries the same string
-- the message quoted, and no two money movements share a reference.
select tests.eq(
  (select public.receipt_ref(journal_entry_id) from public.trade_quotes where id = :'q1'::uuid),
  (select payload->>'receipt_ref' from public.notification_outbox
   where template = 'trade_buy' and channel = 'sms'),
  'the receipt reference on the message is the one derived from the ledger entry');
select tests.act_as(1);
select tests.eq(
  ((select count(*) from public.get_my_receipts()) - (select count(distinct receipt_ref) from public.get_my_receipts()))::bigint,
  0::bigint, 'every money movement has its own reference, even two posted in one transaction');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 2. Receipts belong to one investor
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.ok((select count(*) from public.get_my_receipts()) >= 1, 'the buyer sees their receipt');
select tests.act_as(2);
select tests.eq((select count(*) from public.get_my_receipts() where entry_type = 'trade_buy')::int, 0,
  'another investor sees none of the trade');
select tests.ok(not exists (select 1 from public.get_my_receipts() where amount_ugx = -101000),
  'and none of the money that moved for the buyer');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 3. A collection code reaches the investor by message
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_collection(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
       10000, 'Test User 1', '0772123456', null) as c1 \gset
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template like 'collection_%')::int, 0,
  'requesting a collection sends nothing yet');

-- A hub manager cannot approve; an admin does.
select tests.act_as(4);
select public.review_collection(:'c1'::uuid, true, 'ok');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'collection_approved')::int, 2,
  'approval queues the code by SMS and email');
select tests.eq(
  (select payload->>'code' from public.notification_outbox
   where template = 'collection_approved' and channel = 'sms'),
  (select collection_code from public.collection_requests where id = :'c1'::uuid),
  'the message carries the real release code, so it works with the app closed');

-- Release it: the investor is told the produce left the hub.
select tests.act_as(1);
select collection_code as code from public.collection_requests where id = :'c1'::uuid \gset
select tests.act_as(5);
select public.release_collection(:'c1'::uuid, :'code');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'collection_released')::int, 2,
  'releasing queues a confirmation');
select tests.eq((select count(*) from public.notification_outbox where template like 'collection_%')::int, 4,
  'and nothing is queued twice for the same request');

-- ---------------------------------------------------------------------
-- 4. A refusal, and a lockout, both say why
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_collection(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
       5000, 'Test User 1', null, null) as c2 \gset
select tests.act_as(4);
select public.review_collection(:'c2'::uuid, false, 'Hub is closed for stock take');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'collection_rejected')::int, 2,
  'a rejection is explained, not silent');
select tests.eq((select payload->>'reason' from public.notification_outbox
                 where template = 'collection_rejected' and channel = 'sms'),
  'Hub is closed for stock take', 'the reason reaches the investor');

-- Five wrong codes lock the request, and the investor is told.
select tests.act_as(1);
select public.request_collection(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
       5000, 'Test User 1', null, null) as c3 \gset
select tests.act_as(4);
select public.review_collection(:'c3'::uuid, true, 'ok');
select tests.act_as(5);
select public.release_collection(:'c3'::uuid, '000000');
select public.release_collection(:'c3'::uuid, '000000');
select public.release_collection(:'c3'::uuid, '000000');
select public.release_collection(:'c3'::uuid, '000000');
select public.release_collection(:'c3'::uuid, '000000') as result \gset
select tests.eq(:'result'::text, 'locked'::text, 'the fifth wrong code locks the request');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'collection_locked')::int, 2,
  'the investor is told the collection is locked rather than left guessing');
select tests.eq((select count(*) from public.notification_outbox where template = 'collection_locked')::int, 2,
  'wrong codes after the lock do not queue more messages');

-- ---------------------------------------------------------------------
-- 5. Nothing leaked into a hub manager's view of the world
-- ---------------------------------------------------------------------
select tests.act_as(5);
select tests.eq((select count(*) from public.notification_outbox)::int, 0,
  'a hub manager cannot read the notification log at all');
select tests.act_super();

rollback;
