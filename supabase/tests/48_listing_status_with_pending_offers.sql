-- A listing with another offer still waiting stays `offer_pending` when one offer is withdrawn or declined.
begin;
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset

select tests.make_user(1, 'platform_admin');
select tests.make_user(2);                      -- seller
select tests.make_user(3);                      -- first buyer
select tests.make_user(4);                      -- second buyer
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
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q4 \gset
select public.execute_trade_quote(:'q4'::uuid);

-- ---------------------------------------------------------------------
-- 1. One buyer withdraws while another offer is waiting
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 100000, 1200, null) as l1 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l1'::uuid, 40000, 1150, null) as o1 \gset
select tests.act_as(4);
select public.make_listing_offer(:'l1'::uuid, 30000, 1150, null) as o2 \gset

select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'offer_pending',
  'two offers in: the listing is waiting on the seller');

select tests.act_as(3);
select public.withdraw_listing_offer(:'o1'::uuid);
select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'offer_pending',
  'one buyer withdraws: the other offer is still waiting, so the listing is not back on the market');
select tests.eq((select status::text from public.listing_offers where id = :'o1'::uuid), 'withdrawn', 'and the withdrawn offer is withdrawn');
select tests.eq((select status::text from public.listing_offers where id = :'o2'::uuid), 'pending', 'while the other is untouched');

select tests.act_as(2);
select tests.eq((select count(*) from public.get_my_listings() where listing_id = :'l1'::uuid and offer_status::text = 'pending')::int, 1,
  'the seller still sees the one offer to answer');

-- The last offer goes: now it is back on the market.
select tests.act_as(4);
select public.withdraw_listing_offer(:'o2'::uuid);
select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'active',
  'the last pending offer is withdrawn: the listing is back on the market');

-- ---------------------------------------------------------------------
-- 2. The seller declines one of two offers, then the other
-- ---------------------------------------------------------------------
select tests.act_as(3);
select public.make_listing_offer(:'l1'::uuid, 40000, 1150, null) as o3 \gset
select tests.act_as(4);
select public.make_listing_offer(:'l1'::uuid, 30000, 1150, null) as o4 \gset
select tests.act_as(2);
select public.reject_listing_offer(:'o3'::uuid, 'Too low');
select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'offer_pending',
  'declining one of two offers leaves the listing waiting on the other');
select tests.act_as(2);
select public.reject_listing_offer(:'o4'::uuid, null);
select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'active',
  'declining the last one puts it back on the market');

-- ---------------------------------------------------------------------
-- 3. The same holds when a second offer arrives after the first is gone
-- ---------------------------------------------------------------------
select tests.act_as(3);
select public.make_listing_offer(:'l1'::uuid, 40000, 1150, null) as o5 \gset
select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'offer_pending',
  'a new offer on a listing that was back on the market makes it wait again');

-- ---------------------------------------------------------------------
-- 4. Withdrawing one offer does not stop the seller accepting the other
-- ---------------------------------------------------------------------
select tests.act_as(4);
select public.make_listing_offer(:'l1'::uuid, 30000, 1150, null) as o6 \gset
select tests.act_as(3);
select public.withdraw_listing_offer(:'o5'::uuid);
select tests.act_as(2);
select public.accept_listing_offer(:'o6'::uuid);
select tests.act_super();
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid), 'sold',
  'the seller accepts the remaining offer and the listing is sold');

-- ---------------------------------------------------------------------
-- 5. Refusals are unchanged
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises(format($$select public.withdraw_listing_offer(%L::uuid)$$, :'o6'), '%Offer not found%',
  'a buyer cannot withdraw someone else''s offer');
select tests.act_as(4);
select tests.raises(format($$select public.withdraw_listing_offer(%L::uuid)$$, :'o6'), '%accepted%',
  'and an accepted offer cannot be withdrawn');
select tests.act_as(3);
select tests.raises(format($$select public.reject_listing_offer(%L::uuid)$$, :'o6'), '%Offer not found%',
  'a buyer cannot decline an offer on someone else''s listing');

-- ---------------------------------------------------------------------
-- 6. Listings already in the wrong state are corrected, once
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 50000, 1200, null) as l2 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l2'::uuid, 20000, 1150, null) as o7 \gset
select tests.act_super();
-- The state the old functions left behind: active with an offer pending.
update public.marketplace_listings set status = 'active' where id = :'l2'::uuid;
select tests.eq((select public._repair_listing_status_with_pending_offers())::int, 1, 'the repair corrects the one listing');
select tests.eq((select status::text from public.marketplace_listings where id = :'l2'::uuid), 'offer_pending', 'which is waiting on its offer again');
select tests.eq((select public._repair_listing_status_with_pending_offers())::int, 0, 'and a second run does nothing');

-- Nobody can call the helpers through the API.
select tests.act_as(2);
select tests.raises(format($$select public._relist_if_no_pending_offer(%L::uuid)$$, :'l2'), '%permission denied%',
  'the relist helper is not callable by a user');
select tests.raises($$select public._repair_listing_status_with_pending_offers()$$, '%permission denied%',
  'nor is the repair');

rollback;
