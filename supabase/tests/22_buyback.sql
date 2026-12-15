-- Buying produce back from an investor: funded now, or conditional with a
-- deadline that is really a deadline.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2);                       -- the investor
select tests.make_user(3);                       -- another investor
select tests.approve_kyc(2);
select tests.approve_kyc(3);
select tests.fund(2, 5000000);

select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
insert into public.hubs (code, name) values ('MBL', 'Mbale');
select id as hub2 from public.hubs where code = 'MBL' \gset
select public.publish_price(:'maize'::uuid, 1050, 1000, null, null);
-- Stock for the investors to buy: 1,000 kg on the platform's books.
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  1000000, 0, 0, null, 'A', null, null, 'po-1', _payment_term_id => :'fixture_cash_term'::uuid);
select tests.act_super();

-- Investor 2 buys 200 kg at 1,000/kg.
select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 200000)).id as q1 \gset
select public.execute_trade_quote(:'q1'::uuid);
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 200000::bigint,
  'the investor holds 200 kg to sell back');

-- ---------------------------------------------------------------------
-- 1. Asking, and what gets reserved
-- ---------------------------------------------------------------------
select tests.raises($$select public.request_buyback(gen_random_uuid(), gen_random_uuid(),
    gen_random_uuid(), 500000, 950, 'funded')$$,
  '%Hub not found%', 'a buy-back must name a hub the investor holds stock at');

select tests.raises(format($$select public.request_buyback(gen_random_uuid(), %L::uuid, %L::uuid, 500000, 950, 'funded')$$,
    :'hub', :'maize'),
  '%You hold 200000 g%', 'you cannot ask Luba to buy more than you hold');

select public.request_buyback(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
  100000, 980, 'funded', 'Need the cash for school fees') as r1 \gset
select tests.eq((select status::text from public.buyback_requests where id = :'r1'::uuid),
  'open', 'the request is open and waiting for Luba');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 100000::bigint,
  '100 kg is reserved so it cannot be promised twice');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 100000::bigint,
  'and 100 kg is still free');

-- Retry safety.
select tests.eq(
  (select public.request_buyback(r.client_request_id, :'hub'::uuid, :'maize'::uuid, 100000, 980, 'funded', null)
     from public.buyback_requests r where r.id = :'r1'::uuid),
  :'r1'::uuid, 'asking twice with the same request id returns the same request');

select tests.raises(format($$select public.request_buyback(gen_random_uuid(), %L::uuid, %L::uuid, 150000, 980, 'funded')$$,
    :'hub', :'maize'),
  '%You hold 100000 g%', 'a second request cannot claim the reserved grams');

-- ---------------------------------------------------------------------
-- 2. Luba quotes, and the investor decides
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises(format($$select public.quote_buyback(%L::uuid, 100000, 960, true, null)$$, :'r1'),
  '%Only platform admins%', 'another investor cannot quote a buy-back');

select tests.act_as(1);
select tests.raises(format($$select public.quote_buyback(%L::uuid, 200000, 960, true, null)$$, :'r1'),
  '%asked for up to 100000 g%', 'Luba cannot buy more than was asked for');

-- Luba has no cash on the platform side, so funding anything should be refused.
select tests.raises(format($$select public.quote_buyback(%L::uuid, 100000, 980, true, null)$$, :'r1'),
  '%Luba can fund 0 right now%', 'a funded quote is refused when the cash is not there');

-- All-or-part: buy half, and the other half goes back to being available.
select public.quote_buyback(:'r1'::uuid, 50000, 960, false, 7) as m1 \gset
select tests.eq((select status::text from public.buyback_requests where id = :'r1'::uuid),
  'quoted', 'the request now waits on the investor');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 50000::bigint,
  'selling half releases the other half, so it is not stuck');
select tests.eq((select net_ugx from public.buyback_matches where id = :'m1'::uuid)::bigint,
  48000::bigint, '50 kg at 960 is UGX 48,000 with no fee by default');
select tests.ok((select due_at is not null from public.buyback_matches where id = :'m1'::uuid),
  'a conditional arrangement always has a deadline');

select tests.raises(format($$select public.quote_buyback(%L::uuid, 50000, 960, false, 7)$$, :'r1'),
  '%already quoted%', 'a quoted request cannot be quoted again');

-- Only the investor it belongs to can accept or decline it.
select tests.act_as(3);
select tests.raises(format($$select public.accept_buyback(%L::uuid)$$, :'m1'),
  '%not found%', 'another investor cannot accept somebody else''s buy-back');

select tests.act_as(1);
select tests.raises(format($$select public.accept_buyback(%L::uuid)$$, :'m1'),
  '%not found%', 'an admin cannot accept on the investor''s behalf');

-- ---------------------------------------------------------------------
-- 3. A conditional arrangement is real but not a promise
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.accept_buyback(:'m1'::uuid);
select tests.eq((select status::text from public.buyback_matches where id = :'m1'::uuid),
  'reserved', 'accepting a conditional arrangement does not settle anything');
select tests.eq((select status::text from public.buyback_requests where id = :'r1'::uuid),
  'matched', 'it starts the clock instead');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 50000::bigint,
  'and the produce stays reserved for Luba');

-- Settling before the deadline still needs the cash.
select tests.act_as(1);
select tests.raises(format($$select public.settle_buyback(%L::uuid)$$, :'m1'),
  '%cannot fund%', 'Luba cannot settle with money it does not have — it waits or expires');

-- ---------------------------------------------------------------------
-- 4. Expiry: the deadline passes and the produce comes back
-- ---------------------------------------------------------------------
-- Push the deadline into the past, as time would.
select tests.act_super();
update public.buyback_matches set due_at = now() - interval '1 hour' where id = :'m1'::uuid;
select tests.eq((select public.expire_buyback_matches())::int, 1, 'one arrangement had expired');
select tests.eq((select status::text from public.buyback_matches where id = :'m1'::uuid),
  'expired', 'the arrangement expires rather than becoming a debt');
select tests.eq((select status::text from public.buyback_requests where id = :'r1'::uuid),
  'expired', 'and the request closes with it');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'available')::bigint, 200000::bigint,
  'all 200 kg is the investor''s and available again');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2) and state = 'reserved')::bigint, 0::bigint,
  'nothing is left reserved');
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_kind = 'luba' and state = 'available')::bigint, 800000::bigint,
  'and Luba did not acquire anything it did not pay for');

select tests.eq((select public.expire_buyback_matches())::int, 0, 'expiry is idempotent');

-- An expired arrangement cannot be settled afterwards.
select tests.act_as(1);
select tests.raises(format($$select public.settle_buyback(%L::uuid)$$, :'m1'),
  '%is expired%', 'an expired arrangement cannot be revived by settling it');

-- ---------------------------------------------------------------------
-- 5. A funded buy-back settles immediately, and everything moves
-- ---------------------------------------------------------------------
-- Put cash on the platform side: Luba buys stock from an investor with its own
-- money, which here means crediting platform_trading directly.
select tests.act_super();
insert into public.journal_entries (entry_type, reference, idempotency_key, memo)
values ('adjustment', 'test-cash', 'test-cash', 'fund the platform for the test');
insert into public.journal_lines (entry_id, account_id, debit, credit)
select id, public._system_account('platform_trading'), 1000000, 0
from public.journal_entries where idempotency_key = 'test-cash';

select tests.act_as(2);
select public.request_buyback(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
  200000, 900, 'funded', 'sell the lot') as r2 \gset
select tests.act_as(1);
select public.quote_buyback(:'r2'::uuid, 200000, 950, true, null) as m2 \gset
select tests.eq((select gross_ugx from public.buyback_matches where id = :'m2'::uuid)::bigint,
  190000::bigint, '200 kg at 950 is UGX 190,000');

select tests.act_as(2);
select tests.act_super();
-- 5,000,000 to start; the 200 kg cost 200,000 gross plus the 1,000 flat trade
-- fee, so 201,000 left the wallet, not 201,000 minus something. Pinned as a
-- figure because the next check is a difference off it.
select tests.eq((select tests.balance(2))::bigint, 4789000::bigint,
  'the wallet before the buy-back (5,000,000 less 200,000 of stock less the 1,000 trade fee)');
select tests.act_as(2);
select public.accept_buyback(:'m2'::uuid) as e2 \gset
select tests.eq((select status::text from public.buyback_matches where id = :'m2'::uuid),
  'settled', 'accepting a funded buy-back settles it');
select tests.act_super();
select tests.eq((select tests.balance(2))::bigint, 4789000::bigint + 190000,
  'the money arrived: 190,000 more than before');
select tests.act_as(2);
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_id = tests.uid(2))::bigint, 0::bigint,
  'and the investor holds none of it any more');
-- As the superuser: an investor cannot see rows on accounts they do not own, so
-- asking as the investor would report zero whatever the truth was.
select tests.act_super();
select tests.eq((select coalesce(sum(grams),0) from public.lot_balances
                  where owner_kind = 'luba' and state = 'available')::bigint, 1000000::bigint,
  'Luba owns it all now, back where it started');
select tests.act_as(2);
select tests.eq((select entry_type::text from public.journal_entries where id = :'e2'::uuid),
  'trade_sell', 'the ledger records it as a sale to Luba');
-- Read as the superuser on purpose: journal_lines_select shows a client only the
-- lines on accounts it owns, so the investor would see just their own credit and
-- believe the ledger was lopsided.
select tests.act_super();
select tests.eq((select coalesce(sum(debit),0) from public.journal_lines where entry_id = :'e2'::uuid)::bigint,
  (select coalesce(sum(credit),0) from public.journal_lines where entry_id = :'e2'::uuid)::bigint,
  'and the entry balances');
select tests.eq((select count(*) from public.journal_lines where entry_id = :'e2'::uuid)::int, 2,
  'with two lines: the platform pays, the investor is paid');

-- Retry: accepting again returns the same entry instead of paying twice.
select tests.eq((select public.accept_buyback(:'m2'::uuid))::text, :'e2',
  'accepting again is a no-op that returns the same journal entry');
select tests.act_super();
select tests.eq((select tests.balance(2))::bigint, 4789000::bigint + 190000,
  'and does not pay twice');
select tests.act_as(2);

-- ---------------------------------------------------------------------
-- 6. Nobody else can see it
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.eq((select count(*) from public.buyback_requests)::int, 0,
  'another investor sees none of it');
select tests.eq((select count(*) from public.get_my_buybacks())::int, 0,
  'and has no buy-backs of their own');
select tests.raises($$select * from public.list_buyback_queue()$$,
  '%Not allowed%', 'and cannot see the admin queue');
select tests.raises(format($$select public.request_buyback(gen_random_uuid(), %L::uuid, %L::uuid, 100000, 900, 'funded')$$,
    :'hub', :'maize'),
  '%You hold 0 g%', 'and cannot ask Luba to buy stock they do not have');

select tests.act_as(2);
select tests.eq((select count(*) from public.get_my_buybacks())::int, 2,
  'the investor sees both of their own buy-backs');

-- ---------------------------------------------------------------------
-- 7. The switches
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.update_platform_settings('{"buybacks_enabled": false}'::jsonb, 'pausing buy-backs');
select tests.act_as(2);
select tests.raises(format($$select public.request_buyback(gen_random_uuid(), %L::uuid, %L::uuid, 100000, 900, 'funded')$$,
    :'hub', :'maize'),
  '%not available%', 'the switch turns buy-back requests off');
select tests.act_as(1);
select public.update_platform_settings('{"buybacks_enabled": true}'::jsonb, 'back on');

-- The fee applies when it is set, and never silently.
select public.update_platform_settings('{"buyback_fee_bps": 100}'::jsonb, 'one percent on buy-backs');
select tests.act_as(2);
-- Stock for the fee case, delivered as the admin — receiving is a hub role, and
-- being signed in as the superuser is not the same as being staff.
select tests.act_as(1);
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, null, 'A', null, null, 'po-2', _payment_term_id => :'fixture_cash_term'::uuid);
select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 100000)).id as q2 \gset
select public.execute_trade_quote(:'q2'::uuid);
select public.request_buyback(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 100000, 1000, 'funded') as r3 \gset
select tests.act_as(1);
select public.quote_buyback(:'r3'::uuid, 100000, 1000, false, 3) as m3 \gset
select tests.eq((select gross_ugx from public.buyback_matches where id = :'m3'::uuid)::bigint, 100000::bigint,
  '100 kg at 1,000 is UGX 100,000');
select tests.eq((select fee_ugx from public.buyback_matches where id = :'m3'::uuid)::bigint, 1000::bigint,
  'a 1% fee is UGX 1,000');
select tests.eq((select net_ugx from public.buyback_matches where id = :'m3'::uuid)::bigint, 99000::bigint,
  'so the investor receives 99,000');

rollback;
