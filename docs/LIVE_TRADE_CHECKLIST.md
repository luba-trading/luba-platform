# Live two-account marketplace trade

The marketplace has only been exercised by the SQL and screen tests (`docs/HANDOVER.md`,
`ANALYSIS.md` gap 19). This checklist is how to run one real trade on the live Luba
database and keep the result. It takes about an hour with three test investors and
small amounts. Do it once after each marketplace migration goes live, and write the
outcome in the table at the end.

Each step has three parts: **Do** (on the screen), **See** (what the screen must show)
and **Check** (a query in the Supabase SQL editor). A step passes only if both See and
Check match. If anything does not match, stop, note the step, and do not go on: later
steps depend on it.

## 0. Before you start

- Migrations through `20261218140000_listing_status_with_pending_offers` are applied, and
  `dispatch-notifications` has been redeployed (offer messages are templates in it).
- Three test investors, with KYC approved and an email address you can read:
  **A** (seller), **B** and **C** (buyers). Use real accounts you control, not staff.
  Staff accounts cannot trade.
- Each buyer (B, C) has at least UGX 300,000 in the wallet. A needs enough to buy 100 kg
  from Luba. Fund them through the normal deposit route and let an admin confirm it, so
  that step is tested too.
- One hub with at least 100 kg of the commodity available to sell, and a published
  price. Use a cheap commodity so a mistake costs little.
- Marketplace switched on (Admin → Settings, `marketplace_enabled`). Note the fee
  (`marketplace_fee_bps`, 100 = 1%) and the minimum trade size (`min_trade_grams`).
- Two browsers (or one normal and one private window) so A can be signed in beside a buyer.
- Write down the time you start. Replace `:start` below with it, for example
  `'2026-12-19 09:00+03'`.

### Queries used throughout

Run these before step 1 and after every step. Put the three test emails in the first
line. Keep the output; the totals must add up at the end.

```sql
-- Wallets and fee revenue (UGX)
with p as (select id, email from public.profiles
           where email in ('a@example.com', 'b@example.com', 'c@example.com'))
select p.email, b.balance_ugx
from p join public.account_balances b
  on b.owner_id = p.id and b.account_type = 'investor_wallet'
union all
select 'FEE REVENUE', sum(balance_ugx) from public.account_balances
 where account_type = 'fee_revenue'
order by 1;

-- Holdings by state (grams): available, reserved, ...
with p as (select id, email from public.profiles
           where email in ('a@example.com', 'b@example.com', 'c@example.com'))
select p.email, lb.state, sum(lb.grams) as grams
from p join public.lot_balances lb on lb.owner_kind = 'investor' and lb.owner_id = p.id
group by p.email, lb.state
order by 1, 2;

-- Listings and offers
select l.id as listing, l.status, l.grams, l.asking_price_per_kg, l.expires_at,
       o.id as offer, o.status as offer_status, o.grams as offer_grams,
       o.gross_ugx, o.fee_ugx, o.total_ugx
from public.marketplace_listings l
left join public.listing_offers o on o.listing_id = l.id
where l.created_at > :start
order by l.created_at, o.created_at;

-- Messages queued since the start
select p.email, n.template, n.channel, n.status, n.attempts, n.last_error, n.created_at
from public.notification_outbox n join public.profiles p on p.id = n.recipient_id
where n.created_at > :start
order by n.created_at;

-- The books must balance (should return 0)
select sum(debit) - sum(credit) from public.journal_lines;
```

## 1. A buys produce from Luba

- **Do.** A: Marketplace → **Buy from Luba** (or the Buy screen), buy 100 kg.
- **See.** A's receipt appears; wallet down by the cost.
- **Check.** A has 100,000 g `available` and nothing `reserved`. The books query returns 0.

## 2. A lists some of it

- **Do.** A: **Sell something**: choose the commodity, **60** kg, an asking price a little
  above Luba's, **List it**.
- **See.** Under **Your listings**: 60 kg, status **On the market**. It also shows under
  **For sale now** for B and C, not for A.
- **Check.** One listing, `active`, 60,000 g. A has 40,000 g `available` and 60,000 g
  `reserved` (produce on offer cannot be sold twice). Try to list 50 kg more: refused,
  because only 40 kg is free.

## 3. Two offers

- **Do.** B: **Make an offer** on A's listing for **20** kg at the asking price. C: offer
  **15** kg at a price a little under asking.
- **See.** B and C each see the offer under **Offers you have made**. A sees both under
  **Offers on your produce**, marked **Waiting on you**, and the listing reads **An offer is in**.
- **Check.** Listing `offer_pending`; two offers `pending`. Each offer's `fee_ugx` is the
  gross times `marketplace_fee_bps` / 10,000, rounded, and `total_ugx` = gross + fee.
  The buyer's wallet has **not** moved yet. A has two `market_offer_received` messages
  queued. Try an offer from A on their own listing (refused: "That is your own listing")
  and one above 60 kg (refused).

## 4. One buyer withdraws

- **Do.** B: **Withdraw offer** on their offer.
- **See.** B's offer leaves the list. A sees only C's offer; the listing still reads
  **An offer is in**.
- **Check.** B's offer `withdrawn`; C's `pending`; **listing still `offer_pending`**.
  (Before migration `20261218140000` it went back to `active` here.) Nothing in any wallet.

## 5. The seller accepts one offer (a partial sale)

- **Do.** A: **Accept and get paid** on C's 15 kg offer.
- **See.** A gets a receipt. The listing leaves **For sale now**.
- **Check.**
  - Wallets: C down by `total_ugx`; A up by `net_ugx` (the gross, no fee taken from the
    seller); fee revenue up by `fee_ugx`. The three movements add up exactly, and the
    books query returns 0.
  - Holdings: C has 15,000 g `available`. A has 40,000 + **45,000** = 85,000 g `available`
    and **nothing `reserved`**. The 45 kg that was not sold came back to A.
  - Listing `sold`; C's offer `accepted`. The statement for A and C each shows one line
    for the trade with the same receipt reference.
  - Messages: `market_offer_accepted` to C, `market_sale_completed` to A.

## 6. The seller declines, one at a time

- **Do.** A lists **30** kg. B and C each offer **10** kg. A declines B's offer, then C's.
- **See.** After the first decline, the listing still reads **An offer is in**; after the
  second, **On the market**.
- **Check.** `offer_pending` after the first decline, `active` after the second. B and C
  each get a `market_offer_declined` message. No wallet moves.

## 7. Accepting one closes the other

- **Do.** On the same listing, B and C offer 10 kg each again. A accepts B's.
- **See.** C's offer disappears from **Offers you have made**.
- **Check.** B's offer `accepted`, C's `superseded`. C gets `market_offer_closed`. The
  20 kg left on the listing goes back to A (`available`, nothing `reserved`). Wallets as
  in step 5.

## 8. Taking a listing down

- **Do.** A lists 10 kg. B offers on it. A clicks **Take it down**.
- **See.** The listing leaves **Your listings**. The page does not reload.
- **Check.** Listing `cancelled`; B's offer `superseded`; B gets `market_offer_closed`; A's
  10 kg `available` again, nothing `reserved`.
- **Refusal.** A lists 10 kg and B offers. A opens the market in two tabs, accepts in the
  second tab, then clicks **Take it down** in the stale first tab. The screen must show the
  database's refusal ("That listing is sold") above the list and keep the listing visible,
  and the button must work again.

## 9. A buyer who can no longer pay

- **Do.** A lists 10 kg; B offers; B then spends their wallet down below the offer's
  total (for example by buying from Luba). A tries to accept.
- **See.** A refusal that names the wallet balance and tells A not to accept the offer.
- **Check.** Nothing moved; the offer is still `pending`; A can decline it.

## 10. Expiry (check, do not wait)

- Check that the scheduled expiry job exists and ran (`docs/RUNBOOK.md` section 3). For a
  listing still on the market, `expires_at` should be created time plus
  `marketplace_listing_days`. To see it work without waiting, an admin may set one test
  listing's `expires_at` to a minute ago in the SQL editor and let the job run: the
  listing becomes `expired`, its produce returns to the seller, pending offers become
  `expired`, and buyers get `market_offer_closed`.

## 11. Messages arrive

- Every message above must also reach the inbox you used, not only the outbox. Check
  `status = 'sent'` with no `last_error`. Read two of them (an offer received, a sale
  completed) and confirm the commodity, kilograms, price and receipt reference are right
  and the wording is sensible.

## 12. Closing totals

Run the queries once more and confirm:

- Wallet changes of A, B and C plus the fee revenue change add up to zero overall (money
  moves between wallets and the fee account; none appears or disappears).
- The books query returns 0.
- Total grams held by A, B and C equals what was bought from Luba (100 kg for A, whatever
  B and C bought in steps 5 to 9), and **no grams are left `reserved`** for a listing that
  is `sold`, `cancelled` or `expired`.

```sql
select l.id, l.status, sum(lb.grams) as reserved_grams
from public.marketplace_listings l
join public.lot_balances lb on lb.owner_kind = 'investor' and lb.owner_id = l.seller_id
  and lb.hub_id = l.hub_id and lb.commodity_id = l.commodity_id and lb.state = 'reserved'
where l.status in ('sold', 'cancelled', 'expired')
group by l.id, l.status;   -- should return no rows for these test listings
```

(That query looks at the seller's whole reservation at that hub and commodity, so run
it when A has no other live listing.)

## Result

Copy this table into `docs/HANDOVER.md` or the changelog when done.

| Date | Who ran it | Migration level | Steps passed | Steps failed (and what happened) |
|------|------------|-----------------|--------------|----------------------------------|
|      |            |                 |              |                                  |
