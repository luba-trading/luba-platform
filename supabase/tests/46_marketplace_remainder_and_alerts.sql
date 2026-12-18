-- A partial sale returns the unsold produce, earlier stranded stock is released, and offers send messages.
begin;
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset

select tests.make_user(1, 'platform_admin');
select tests.make_user(2);                      -- seller
select tests.make_user(3);                      -- buyer
select tests.make_user(4);                      -- a second buyer
select tests.approve_kyc(2);
select tests.approve_kyc(3);
select tests.approve_kyc(4);
select tests.fund(2, 5000000);
select tests.fund(3, 5000000);
select tests.fund(4, 5000000);

select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
select public.publish_price(:'maize'::uuid, 1050, 1000, null, null);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  2000000, 0, 0, null, 'A', null, null, 'po-1', _payment_term_id => :'fixture_cash_term'::uuid);

select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 300000)).id as q2 \gset
select public.execute_trade_quote(:'q2'::uuid);
select tests.act_as(3);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q3 \gset
select public.execute_trade_quote(:'q3'::uuid);
select tests.act_as(4);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000)).id as q4 \gset
select public.execute_trade_quote(:'q4'::uuid);

-- ---------------------------------------------------------------------
-- 1. Two listings; selling part of the first returns the rest of the first only
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 100000, 1200, null) as l1 \gset
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 60000, 1100, null) as l2 \gset

select tests.act_as(3);
select public.make_listing_offer(:'l1'::uuid, 40000, 1150, null) as o1 \gset
select tests.act_as(4);
select public.make_listing_offer(:'l1'::uuid, 10000, 1150, null) as o2 \gset

select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o1' || ':received:%' and recipient_id = tests.uid(2))::int, 1,
  'the seller is told when an offer arrives');
select tests.eq((select payload ->> 'grams' from public.notification_outbox
                  where idempotency_key = 'listing_offer:' || :'o1' || ':received:email'), '40000',
  'and the message carries the quantity offered');
select tests.eq((select count(*) from public.notification_outbox where recipient_id in (tests.uid(3), tests.uid(4)) and template like 'market_%')::int, 0,
  'buyers are not messaged for making an offer');

select tests.act_as(2);
select public.accept_listing_offer(:'o1'::uuid) as e1 \gset
select tests.act_super();

select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'sold', 'the first listing is sold');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 60000::bigint,
  'only the second listing''s 60 kg is still held: the unsold 60 kg of the first came back');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 200000::bigint,
  'the seller has 200 kg available: 140 never listed plus the 60 kg returned');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(3) and state = 'available')::bigint, 90000::bigint,
  'the buyer holds the 40 kg they bought on top of their 50 kg');

-- The same release happens once, however often the seller retries.
select tests.act_as(2);
select public.accept_listing_offer(:'o1'::uuid);
select tests.act_super();
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 60000::bigint,
  'a retried accept releases nothing more');

-- The second listing is untouched and cancels cleanly.
select tests.act_as(2);
select public.cancel_listing(:'l2'::uuid);
select tests.act_super();
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 0::bigint,
  'cancelling the other listing returns its own 60 kg and nothing is left held');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 260000::bigint,
  'and the seller holds the 260 kg they still own, all available');

-- A sale of the whole listing has no remainder, so no release.
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 20000, 1100, null) as l3 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l3'::uuid, 20000, 1100, null) as o3 \gset
select tests.act_as(2);
select public.accept_listing_offer(:'o3'::uuid);
select tests.act_super();
select tests.eq((select count(*) from public.lot_movements
                  where reference = :'l3' and state = 'reserved' and grams < 0)::int, 0,
  'selling a listing in full releases nothing, because nothing was left');

-- ---------------------------------------------------------------------
-- 2. Messages for what happened to each offer
-- ---------------------------------------------------------------------
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o1' || ':accepted:%' and recipient_id = tests.uid(3))::int, 1,
  'the buyer is told their offer was accepted');
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o1' || ':sold:%' and recipient_id = tests.uid(2))::int, 1,
  'and the seller gets a confirmation of the sale');
-- The reference's sequence number depends on every entry posted that day, and inside one
-- test transaction they all share a timestamp, so only its shape and agreement are checked.
select tests.ok((select payload ->> 'receipt_ref' ~ '^LB-[0-9]{6}-[0-9]{6}$' from public.notification_outbox
                  where idempotency_key = 'listing_offer:' || :'o1' || ':accepted:email'),
  'the buyer''s message carries a receipt reference');
select tests.eq((select payload ->> 'receipt_ref' from public.notification_outbox
                  where idempotency_key = 'listing_offer:' || :'o1' || ':accepted:email'),
  (select payload ->> 'receipt_ref' from public.notification_outbox
                  where idempotency_key = 'listing_offer:' || :'o1' || ':sold:email'),
  'and the seller''s message carries the same one');
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o2' || ':closed:%' and recipient_id = tests.uid(4))::int, 1,
  'the competing buyer is told their offer closed');
select tests.eq((select count(*) from public.notification_outbox where idempotency_key like 'listing_offer:' || :'o1' || ':accepted:%')::int, 1,
  'a retried accept does not message twice');

-- Declined, withdrawn and expired.
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 30000, 1100, null) as l4 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l4'::uuid, 10000, 1050, null) as o4 \gset
select tests.act_as(4);
select public.make_listing_offer(:'l4'::uuid, 10000, 1050, null) as o5 \gset
select tests.act_as(2);
select public.reject_listing_offer(:'o4'::uuid, 'Too low');
select tests.act_as(4);
select public.withdraw_listing_offer(:'o5'::uuid);
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o4' || ':declined:%' and recipient_id = tests.uid(3))::int, 1,
  'a declined offer tells the buyer');
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o5' || ':%' and idempotency_key not like '%:received:%')::int, 0,
  'a withdrawal tells nobody: the buyer did it themselves');

select tests.act_as(3);
select public.make_listing_offer(:'l4'::uuid, 10000, 1050, null) as o6 \gset
select tests.act_super();
update public.marketplace_listings set expires_at = now() - interval '1 hour' where id = :'l4'::uuid;
select tests.eq((select public.expire_listings())::int, 1, 'the listing expires');
select tests.eq((select count(*) from public.notification_outbox
                  where idempotency_key like 'listing_offer:' || :'o6' || ':closed:%' and recipient_id = tests.uid(3))::int, 1,
  'and an offer left on it tells the buyer it closed');

-- ---------------------------------------------------------------------
-- 3. Stock stranded by the old behaviour is released, once
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 40000, 1100, null) as l5 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l5'::uuid, 25000, 1100, null) as o7 \gset
select tests.act_as(2);
select public.accept_listing_offer(:'o7'::uuid);
select tests.act_super();
-- Put the books back the way the old function left them: the 15 kg remainder still
-- reserved, with no release recorded. Ledger rows cannot be deleted by anyone, so the
-- fixture switches the triggers off for these two statements only.
set session_replication_role = replica;
delete from public.lot_movements where reference = :'l5' and movement_type = 'reservation' and note like 'Sale accepted%';
set session_replication_role = origin;

select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 15000::bigint,
  'fixture: 15 kg is stranded in reserved against a sold listing');

select tests.eq((select public._release_stranded_listing_remainders())::int, 1,
  'the repair finds exactly the one stranded listing: earlier releases and full sales are left alone');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 0::bigint,
  'and returns the 15 kg to the seller');
select tests.eq((select public._release_stranded_listing_remainders())::int, 0, 'running it again does nothing');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 215000::bigint,
  'the seller holds 215 kg, all available: 260 less the 20 and 25 kg sold');

-- Nobody can call the helpers through the API.
select tests.act_as(2);
select tests.raises($$select public._release_stranded_listing_remainders()$$, '%permission denied%',
  'the repair is not callable by a user');
select tests.raises(format($$select public._release_listing_reservation(%L::uuid, 1000, 'x', null)$$, :'l5'), '%permission denied%',
  'nor is the release helper');

rollback;
