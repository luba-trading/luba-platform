-- Investors selling to each other: a listing, an offer, money, then ownership.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');    -- admin
select tests.make_user(2);                      -- seller
select tests.make_user(3);                      -- buyer
select tests.make_user(4);                      -- a second buyer, who will lose the race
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

-- Both investors get stock at the same hub, so ownership can move without grain
-- moving: that is the whole reason both sides need a holding there.
select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 200000)).id as q1 \gset
select public.execute_trade_quote(:'q1'::uuid);
select tests.act_as(3);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q3 \gset
select public.execute_trade_quote(:'q3'::uuid);
select tests.act_as(4);
select tests.act_super();
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 200000::bigint,
  'the seller holds 200 kg to list');

-- ---------------------------------------------------------------------
-- 1. Listing
-- ---------------------------------------------------------------------
select tests.act_as(2);
select tests.raises(format($$select public.create_listing(gen_random_uuid(), %L::uuid, %L::uuid, 900000, 1200)$$,
    :'hub', :'maize'),
  '%You hold 200000 g%', 'cannot list more than you hold');

select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 100000, 1200,
  'Clean, dried, in Kampala') as l1 \gset
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid),
  'active', 'the listing is live');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 100000::bigint,
  'and 100 kg is reserved for it, so it cannot be listed twice');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 100000::bigint,
  'the other 100 kg stays available');

select tests.eq((select public.create_listing((select client_request_id from public.marketplace_listings where id = :'l1'::uuid),
    :'hub'::uuid, :'maize'::uuid, 100000, 1200)), :'l1'::uuid,
  'listing twice with the same request id returns the same listing');

-- Everyone signed in can see it; it is a market.
select tests.act_as(3);
select tests.eq((select count(*) from public.list_marketplace())::int, 1, 'another investor sees the listing');
select tests.eq((select is_mine from public.list_marketplace())::text, 'false', 'and knows it is not theirs');
select tests.act_as(2);
select tests.eq((select is_mine from public.list_marketplace())::text, 'true', 'the seller sees it as theirs');
select tests.eq((select published_sell_ugx from public.list_marketplace())::bigint, 1000::bigint,
  'with the published price beside it, so the asking price can be judged');

-- ---------------------------------------------------------------------
-- 2. Offers
-- ---------------------------------------------------------------------
select tests.act_as(2);
select tests.raises(format($$select public.make_listing_offer(%L::uuid, 10000, 1200)$$, :'l1'),
  '%your own listing%', 'you cannot buy your own produce back');

select tests.act_as(3);
select tests.raises(format($$select public.make_listing_offer(%L::uuid, 150000, 1200)$$, :'l1'),
  '%up to 100000 g%', 'an offer cannot exceed what is listed');

select tests.act_as(3);
-- Buyer 3 already holds maize at this hub, so the produce has somewhere to land.
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(3) and state = 'available')::bigint, 50000::bigint,
  'the buyer holds maize at the hub, so the produce has somewhere to land');

-- A 1% fee is the default: 50 kg at 1,150 = 57,500 + 575 fee.
select public.make_listing_offer(:'l1'::uuid, 50000, 1150, 'Can pay now') as o1 \gset
select tests.eq((select gross_ugx from public.listing_offers where id = :'o1'::uuid)::bigint, 57500::bigint,
  '50 kg at 1,150 is UGX 57,500');
select tests.eq((select fee_ugx from public.listing_offers where id = :'o1'::uuid)::bigint, 575::bigint,
  'the platform fee is 1% = UGX 575');
select tests.eq((select total_ugx from public.listing_offers where id = :'o1'::uuid)::bigint, 58075::bigint,
  'the buyer pays the fee on top: UGX 58,075');
select tests.eq((select net_ugx from public.listing_offers where id = :'o1'::uuid)::bigint, 57500::bigint,
  'and the seller receives the price in full: UGX 57,500');
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid),
  'offer_pending', 'the listing is held while an offer is live');

select tests.raises(format($$select public.make_listing_offer(%L::uuid, 10000, 1150)$$, :'l1'),
  '%duplicate key%', 'one live offer per buyer per listing');

-- ---------------------------------------------------------------------
-- 3. Accepting is paying
-- ---------------------------------------------------------------------
-- Only the seller decides. The buyer, and anyone else, gets nowhere.
select tests.act_as(3);
select tests.raises(format($$select public.accept_listing_offer(%L::uuid)$$, :'o1'),
  '%not found%', 'the buyer cannot accept their own offer');
select tests.act_as(4);
select tests.raises(format($$select public.accept_listing_offer(%L::uuid)$$, :'o1'),
  '%not found%', 'nor can a bystander accept somebody else''s offer');

-- The money has to be there at the moment it moves, not when the offer was made.
select tests.act_super();
-- 50 kg at 1,050/kg is 52,500, plus the 1,000 flat trade fee: 53,500 spent on stock.
select tests.eq((select tests.balance(3))::bigint, 5000000::bigint - 53500,
  'the buyer''s wallet before the sale');
select tests.act_as(2);
select public.accept_listing_offer(:'o1'::uuid) as e1 \gset

select tests.eq((select status::text from public.listing_offers where id = :'o1'::uuid),
  'accepted', 'the offer is accepted');
select tests.eq((select status::text from public.marketplace_listings where id = :'l1'::uuid),
  'sold', 'and the listing is sold');
select tests.act_super();
select tests.eq((select tests.balance(3))::bigint, (5000000::bigint - 53500) - 58075,
  'the buyer paid the total, fee included');
select tests.eq((select tests.balance(2))::bigint, (5000000::bigint - 211000) + 57500,
  'the seller received the price in full');
select tests.eq((select coalesce(sum(debit),0) from public.journal_lines where entry_id = :'e1'::uuid)::bigint,
  (select coalesce(sum(credit),0) from public.journal_lines where entry_id = :'e1'::uuid)::bigint,
  'the journal entry balances');

-- Ownership moved, over the same physical grams.
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 150000::bigint,
  'the seller holds 150 kg: the 100 kg never listed and the 50 kg of the listing that was not sold');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(3) and state = 'available')::bigint, 100000::bigint,
  'the buyer holds 50 kg more than before');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 0::bigint,
  'nothing stays reserved: the 50 kg that was not sold went back to the seller when the listing sold');
select tests.eq((select count(*) from public.lot_movements
                  where reference = :'l1' and state = 'reserved' and grams < 0 and owner_id = tests.uid(2))::int, 1,
  'and that release is one movement against the listing, which is what marks it released');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_kind = 'luba' and state = 'available')::bigint, 1750000::bigint,
  'and Luba''s own stock did not change: 2,000 kg less the 200 and 50 kg the investors bought');

-- Cost basis, both sides. Without this the seller reports the whole price as profit.
select tests.eq((select coalesce(sum(cost_ugx),0) from public.lot_costs
                  where investor_id = tests.uid(3) and journal_entry_id = :'e1'::uuid)::bigint,
  (select gross_ugx from public.listing_offers where id = :'o1'::uuid)::bigint,
  'the buyer''s cost went up by what they paid');
select tests.eq((select coalesce(sum(grams),0) from public.lot_cost_movements
                  where investor_id = tests.uid(2) and journal_entry_id = :'e1'::uuid and grams > 0)::bigint,
  50000::bigint, 'the seller''s cost came off the grams that left');

-- Retry safety: accepting again must not pay twice.
select tests.act_as(2);
select tests.eq((select public.accept_listing_offer(:'o1'::uuid))::text, :'e1',
  'accepting again returns the same journal entry');
select tests.act_super();
select tests.eq((select tests.balance(2))::bigint, (5000000::bigint - 211000) + 57500,
  'and does not pay twice');

-- ---------------------------------------------------------------------
-- 4. Two buyers, one listing: the second acceptance must not be able to pay for
--    produce that has already gone.
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 60000, 1100, null) as l2 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l2'::uuid, 60000, 1100, null) as o2 \gset
select tests.act_as(4);
select tests.raises(format($$select public.make_listing_offer(%L::uuid, 10000, 1100)$$, :'l2'),
  '%You do not hold any%', 'a buyer with no maize at the hub cannot buy there');

-- Buyer 4 buys into that hub, and then may compete for the same produce.
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000)).id as q4 \gset
select public.execute_trade_quote(:'q4'::uuid);
select public.make_listing_offer(:'l2'::uuid, 20000, 1100, 'I only want 20 kg') as o4 \gset
-- Read as the seller: listing_offers_select hides an offer from anyone who is not
-- one of its two parties, so a buyer counting them would only ever see their own.
select tests.act_as(2);
select tests.eq((select count(*) from public.listing_offers
                  where listing_id = :'l2'::uuid and status = 'pending')::int, 2,
  'two buyers may hold competing offers on one listing');

-- The seller takes the first. That transfers 60 kg, so the second offer has
-- nothing left behind it and must fail rather than pay for air.
select public.accept_listing_offer(:'o2'::uuid);
select tests.act_super();
select tests.eq((select status::text from public.listing_offers where id = :'o4'::uuid),
  'superseded', 'accepting one offer closes the others on that listing');
select tests.act_as(2);
select tests.raises(format($$select public.accept_listing_offer(%L::uuid)$$, :'o4'),
  '%is superseded%', 'and a superseded offer cannot be accepted afterwards');
select tests.act_super();
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(4) and state = 'available')::bigint, 20000::bigint,
  'buyer 4 still holds only the 20 kg they bought from Luba, and paid for nothing else');

-- ---------------------------------------------------------------------
-- 5. Withdrawing, rejecting and cancelling all give the produce back
-- ---------------------------------------------------------------------
-- Draw the listing back up from scratch: l2 was sold in section 4.
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 40000, 1100, null) as l4 \gset
select tests.act_as(3);
select public.make_listing_offer(:'l4'::uuid, 40000, 1100, null) as o5 \gset
select public.withdraw_listing_offer(:'o5'::uuid);
select tests.eq((select status::text from public.marketplace_listings where id = :'l4'::uuid),
  'active', 'withdrawing an offer puts the listing back on the market');

select tests.act_as(4);
select public.make_listing_offer(:'l4'::uuid, 10000, 1050, null) as o3 \gset
select tests.act_as(2);
select public.reject_listing_offer(:'o3'::uuid, 'Too low');
select tests.eq((select status::text from public.listing_offers where id = :'o3'::uuid),
  'rejected', 'the seller can reject an offer');
select tests.eq((select status::text from public.marketplace_listings where id = :'l4'::uuid),
  'active', 'and the listing stays live for someone else');

select public.cancel_listing(:'l4'::uuid);
select tests.eq((select status::text from public.marketplace_listings where id = :'l4'::uuid),
  'cancelled', 'the seller can take a listing down');
select tests.act_super();
-- l1 released its remainder when it sold, so nothing else is held: this is the count
-- that proves cancellation released l4's 40 kg and nothing else.
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 0::bigint,
  'and gets the cancelled listing''s 40 kg back, leaving nothing held');

-- ---------------------------------------------------------------------
-- 6. Expiry
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 30000, 1100, null) as l3 \gset
select tests.act_super();
update public.marketplace_listings set expires_at = now() - interval '1 hour' where id = :'l3'::uuid;
select tests.eq((select public.expire_listings())::int, 1, 'one listing had expired');
select tests.eq((select status::text from public.marketplace_listings where id = :'l3'::uuid),
  'expired', 'it expires rather than sitting on the market forever');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 0::bigint,
  'and the produce returns to the seller, so nothing is still held');
select tests.eq((select public.expire_listings())::int, 0, 'expiry is idempotent');

select tests.act_as(2);
select tests.eq((select count(*) from public.list_marketplace()
                  where listing_id = :'l3'::uuid)::int, 0,
  'an expired listing is not on the market any more');

-- An expired listing cannot be bought.
select tests.act_as(3);
select tests.raises(format($$select public.make_listing_offer(%L::uuid, 10000, 1100)$$, :'l3'),
  '%is expired%', 'nobody can offer on an expired listing');

-- ---------------------------------------------------------------------
-- 7. Who can see what
-- ---------------------------------------------------------------------
select tests.act_as(4);
select tests.eq((select count(*) from public.listing_offers)::int, 2,
  'a buyer sees their own offers, and not the seller or the other buyer''s');
select tests.act_as(2);
select tests.eq((select count(*) from public.get_my_offers())::int, 0,
  'the seller has made no offers');
select tests.eq((select count(*) from public.get_my_listings())::int, 4,
  'and sees all four listings of their own, sold, cancelled and expired alike');

-- ---------------------------------------------------------------------
-- 8. The switches
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.update_platform_settings('{"marketplace_enabled": false}'::jsonb, 'closing the market');
select tests.act_as(2);
select tests.raises(format($$select public.create_listing(gen_random_uuid(), %L::uuid, %L::uuid, 10000, 1100)$$,
    :'hub', :'maize'),
  '%not open%', 'the switch closes the marketplace');
select tests.act_as(1);
select public.update_platform_settings('{"marketplace_enabled": true, "marketplace_fee_bps": 0}'::jsonb, 'no fee');

rollback;
