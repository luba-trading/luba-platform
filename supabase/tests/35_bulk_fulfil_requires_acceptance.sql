-- A bulk offer can be fulfilled only once the buyer and an admin have both accepted the terms.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(4);
insert into public.user_roles (user_id, role) values (tests.uid(4), 'bulk_buyer');

insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'KLA';
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

-- 100 kg of Luba-owned stock at Kampala.
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'out-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot_id \gset

select tests.act_as(4);
select public.submit_bulk_offer(gen_random_uuid(), :'maize'::uuid, :'hub'::uuid, 50000, 1500) as offer \gset

select tests.act_as(1);
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'a pending offer cannot be fulfilled');
select public.review_bulk_offer(:'offer'::uuid, 'under_review');
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'an offer under review cannot be fulfilled');
select public.negotiate_bulk_offer(:'offer'::uuid, 50, 1400, 'counter');
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'a negotiating offer cannot be fulfilled');
select tests.eq((select count(*)::int from public.commercial_sales), 0, 'no sale was recorded by the refused attempts');

-- The counter has to be accepted by the buyer, not just by an admin.
select tests.raises(format($$select public.review_bulk_offer(%L, 'accepted', 'ok')$$, :'offer'), '%buyer must accept%',
  'an admin cannot accept negotiated terms on the buyer''s behalf');
select tests.act_as(2);
select tests.raises(format($$select public.accept_bulk_offer_terms(%L)$$, :'offer'), '%Only bulk buyers%',
  'only a bulk buyer can accept terms');
select tests.act_as(4);
select public.accept_bulk_offer_terms(:'offer'::uuid);
select tests.act_as(1);
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'an offer the buyer agreed to still needs an admin to accept it');
select public.negotiate_bulk_offer(:'offer'::uuid, 50, 1300, 'lower');
select tests.raises(format($$select public.review_bulk_offer(%L, 'accepted', 'ok')$$, :'offer'), '%buyer must accept%',
  'a new counter needs the buyer to agree again');
select tests.act_as(4);
select public.accept_bulk_offer_terms(:'offer'::uuid);
select tests.act_as(1);
select public.review_bulk_offer(:'offer'::uuid, 'accepted', 'Agreed');
select public.fulfil_bulk_offer(:'offer'::uuid, :'hub'::uuid);
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'offer'::uuid), 'fulfilled',
  'an accepted offer can be fulfilled');
select tests.eq((select quantity_grams::bigint from public.commercial_sales limit 1), 50000::bigint,
  'the sale is for the negotiated quantity');
select tests.raises(format($$select public.fulfil_bulk_offer(%L, %L)$$, :'offer', :'hub'), '%must be accepted%',
  'an offer cannot be fulfilled twice');

-- A buyer who counters after agreeing withdraws the agreement; a buyer may cancel until acceptance.
select tests.act_as(4);
select public.submit_bulk_offer(gen_random_uuid(), :'maize'::uuid, :'hub'::uuid, 10000, 1500) as o2 \gset
select tests.act_as(1);
select public.negotiate_bulk_offer(:'o2'::uuid, 10, 1400, 'counter');
select tests.act_as(4);
select public.accept_bulk_offer_terms(:'o2'::uuid);
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'o2'::uuid), 'buyer_agreed',
  'the buyer''s agreement is recorded');
select public.post_bulk_offer_message(:'o2'::uuid, 'Can you do less?', 10, 1250);
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'o2'::uuid), 'negotiating',
  'a buyer counter withdraws the agreement');
select public.accept_bulk_offer_terms(:'o2'::uuid);
select public.cancel_bulk_offer(:'o2'::uuid);
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'o2'::uuid), 'cancelled',
  'a buyer can cancel an offer they agreed to, before an admin accepts');

rollback;
