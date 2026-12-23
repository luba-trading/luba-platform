-- Who pays Luba's marketplace fee is Luba's choice, and the arrangement stays with the offer.
begin;
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset

select tests.make_user(1, 'platform_admin');
select tests.make_user(2);   -- seller
select tests.make_user(3);   -- buyer
select tests.approve_kyc(2);
select tests.approve_kyc(3);
select tests.fund(2, 5000000);
select tests.fund(3, 5000000);

select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
select public.publish_price(:'maize'::uuid, 1050, 1000, null, null);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  2000000, 0, 0, null, 'A', null, null, 'po-1', _payment_term_id => :'fixture_cash_term'::uuid);

select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 200000)).id as q1 \gset
select public.execute_trade_quote(:'q1'::uuid);
select tests.act_as(3);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q3 \gset
select public.execute_trade_quote(:'q3'::uuid);

select tests.act_as(2);
select public.create_listing(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 100000, 1200) as l1 \gset

-- 1. The default is the old behaviour: the buyer pays.
select tests.act_super();
select tests.eq((select marketplace_fee_payer from public.platform_settings), 'buyer', 'the fee is the buyer''s by default');

-- 2. Only an admin can change it, and only to a known value.
select tests.act_as(3);
select tests.raises($$select public.update_platform_settings('{"marketplace_fee_payer": "seller"}'::jsonb)$$,
  '%Only a platform admin%', 'an investor cannot change who pays');
select tests.act_as(1);
select tests.raises($$select public.update_platform_settings('{"marketplace_fee_payer": "both"}'::jsonb)$$,
  '%check constraint%', 'there is no "both" yet');

-- 3. A buyer-pays offer made first keeps its arrangement when Luba switches.
select tests.act_as(3);
select public.make_listing_offer(:'l1'::uuid, 50000, 1150) as o_buyer \gset
select tests.eq((select fee_payer from public.listing_offers where id = :'o_buyer'::uuid), 'buyer', 'the offer records buyer-pays');
select tests.eq((select total_ugx from public.listing_offers where id = :'o_buyer'::uuid)::bigint, 58075::bigint, 'buyer pays 57,500 + 575');
select tests.eq((select net_ugx   from public.listing_offers where id = :'o_buyer'::uuid)::bigint, 57500::bigint, 'seller gets 57,500');

select tests.act_as(1);
select public.update_platform_settings('{"marketplace_fee_payer": "seller"}'::jsonb, 'seller pays from now');
select tests.eq((select fee_payer from public.listing_offers where id = :'o_buyer'::uuid), 'buyer',
  'switching the setting does not change an offer already waiting');

-- 4. Withdraw, then offer again under seller-pays.
select tests.act_as(3);
select public.withdraw_listing_offer(:'o_buyer'::uuid);
select public.make_listing_offer(:'l1'::uuid, 50000, 1150) as o_seller \gset
select tests.eq((select fee_payer from public.listing_offers where id = :'o_seller'::uuid), 'seller', 'the new offer records seller-pays');
select tests.eq((select fee_ugx   from public.listing_offers where id = :'o_seller'::uuid)::bigint, 575::bigint,   'same fee: 1% of 57,500');
select tests.eq((select total_ugx from public.listing_offers where id = :'o_seller'::uuid)::bigint, 57500::bigint, 'the buyer pays the price and nothing more');
select tests.eq((select net_ugx   from public.listing_offers where id = :'o_seller'::uuid)::bigint, 56925::bigint, 'the seller receives the price less the fee');

-- the readers say who bears it
select tests.eq((select fee_payer from public.get_my_offers() where offer_id = :'o_seller'::uuid), 'seller', 'the buyer''s list says seller-pays');
select tests.act_as(2);
select tests.eq((select offer_fee_payer from public.get_my_listings() where offer_id = :'o_seller'::uuid), 'seller', 'the seller''s list says seller-pays');
select tests.eq((select offer_fee_ugx from public.get_my_listings() where offer_id = :'o_seller'::uuid)::bigint, 575::bigint, 'and shows the fee');
select tests.eq((select offer_net_ugx from public.get_my_listings() where offer_id = :'o_seller'::uuid)::bigint, 56925::bigint, 'and what lands in their wallet');

-- 5. Accepting moves exactly that money, and the entry balances.
select tests.act_super();
select tests.balance(3) as buyer_before \gset
select tests.balance(2) as seller_before \gset
select tests.act_as(2);
select public.accept_listing_offer(:'o_seller'::uuid) as e1 \gset
select tests.act_super();
select tests.eq((:'buyer_before'::bigint - tests.balance(3))::bigint, 57500::bigint, 'the buyer paid 57,500, no fee on top');
select tests.eq((tests.balance(2) - :'seller_before'::bigint)::bigint, 56925::bigint, 'the seller received 56,925');
select tests.eq((select coalesce(sum(credit),0) from public.journal_lines
                  where entry_id = :'e1'::uuid and account_id = public._system_account('fee_revenue'))::bigint,
  575::bigint, 'Luba''s fee revenue is the same 575 either way');
select tests.eq((select coalesce(sum(debit),0) from public.journal_lines where entry_id = :'e1'::uuid)::bigint,
  (select coalesce(sum(credit),0) from public.journal_lines where entry_id = :'e1'::uuid)::bigint,
  'the entry balances');

-- 6. The database refuses an offer whose numbers do not match its stated arrangement.
select tests.raises(format($$update public.listing_offers set fee_payer = 'buyer' where id = %L::uuid$$, :'o_seller'),
  '%', 'a recorded trade cannot be relabelled to a different arrangement');

rollback;
