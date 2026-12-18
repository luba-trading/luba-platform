-- Marketplace follow-ups: a partial sale no longer strands stock, offers send
-- messages, and a hub with rejected stock waiting cannot be closed.
-- =====================================================================
-- 1. A partial sale released nothing.
--    accept_listing_offer marked the listing `sold` and moved only the offered
--    grams. The rest stayed reserved against a listing that cancel_listing and
--    expire_listings both skip, so it was never released. Decision (18 Dec 2026):
--    on accept, the unsold remainder goes back to the seller (BUSINESS_DECISIONS
--    8.5). This migration fixes the function and releases what is already stuck.
-- 2. Nobody was told about an offer, an acceptance or a refusal. The outbox now
--    gets a message for each, queued by a trigger in the same transaction.
-- 3. Rejected stock awaiting an outcome did not block closing a hub (section 3.1).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1a. One place that returns a listing's reserved grams to its seller
-- ---------------------------------------------------------------------
-- Same lots, same order and same movement shape as cancel_listing, so a statement
-- reads the same however the produce came back. Returns how many grams it moved.
create or replace function public._release_listing_reservation(
  _listing_id uuid, _grams bigint, _note text, _by uuid
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  _l     public.marketplace_listings;
  _left  bigint := _grams;
  _take  bigint;
  _group uuid := gen_random_uuid();
  r      record;
begin
  select * into _l from public.marketplace_listings where id = _listing_id;
  if not found then
    raise exception 'Listing not found';
  end if;

  for r in
    select lb.lot_id, lb.grams
    from public.lot_balances lb
    join public.stock_lots l on l.id = lb.lot_id
    where lb.owner_kind = 'investor' and lb.owner_id = _l.seller_id
      and lb.hub_id = _l.hub_id and lb.commodity_id = _l.commodity_id and lb.state = 'reserved'
    order by l.received_at desc, l.lot_number desc
  loop
    exit when _left = 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (r.lot_id, _group, 'investor', _l.seller_id, 'reserved',  -_take, 'reservation', _listing_id::text, _note, _by),
      (r.lot_id, _group, 'investor', _l.seller_id, 'available',  _take, 'reservation', _listing_id::text, _note, _by);
    _left := _left - _take;
  end loop;

  return _grams - _left;
end;
$$;
revoke execute on function public._release_listing_reservation(uuid, bigint, text, uuid)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 1b. Accepting an offer releases what was not sold
-- ---------------------------------------------------------------------
create or replace function public.accept_listing_offer(_offer_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me      uuid := auth.uid();
  _o       public.listing_offers;
  _l       public.marketplace_listings;
  _entry   uuid;
  _buyer_w uuid;
  _seller_w uuid;
  _wallet  bigint;
  _left    bigint;
  _take    bigint;
  _grams   bigint;
  _alloc   jsonb := '[]'::jsonb;
  _n       integer := 0;
  _i       integer;
  _lot     uuid;
  _lg      bigint;
  _rem     bigint;
  r        record;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.listing_offers where id = _offer_id for update;
  if not found or _o.seller_id <> _me then
    raise exception 'Offer not found';
  end if;
  if _o.status = 'accepted' then
    return _o.journal_entry_id;   -- retry
  end if;
  if _o.status <> 'pending' then
    raise exception 'That offer is %', _o.status;
  end if;

  select * into _l from public.marketplace_listings where id = _o.listing_id for update;
  if _l.expires_at <= now() then
    raise exception 'That listing has expired — reject the offer instead';
  end if;

  -- §8.6, again, and for real this time: the money is checked at the moment it
  -- moves, not when the offer was made. A buyer can withdraw funds in between.
  _buyer_w  := public._wallet_account(_o.buyer_id);
  _seller_w := public._wallet_account(_o.seller_id);
  perform 1 from public.money_accounts where id = _buyer_w for update;
  perform 1 from public.money_accounts where id = _seller_w for update;
  _wallet := public._account_balance(_buyer_w);
  if _o.total_ugx > _wallet then
    raise exception 'The buyer''s wallet holds %, which no longer covers %. Do not accept this offer.',
      greatest(_wallet, 0), _o.total_ugx;
  end if;

  -- The reserved grams must still be there. If they are not, the seller has been
  -- selling the same produce twice and this must not quietly transfer a shortfall.
  select coalesce(sum(grams), 0) into _grams
    from public.lot_balances
   where owner_kind = 'investor' and owner_id = _o.seller_id
     and hub_id = _l.hub_id and commodity_id = _l.commodity_id and state = 'reserved';
  if _grams < _o.grams then
    raise exception 'Only % g of the % g are still reserved — do not accept this offer',
      _grams, _o.grams;
  end if;

  perform public._lock_stock(_l.hub_id, _l.commodity_id);

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values ('market_trade', 'MK-' || upper(substr(_o.id::text, 1, 8)),
          'listing_offer:' || _o.id,
          'Investor-to-investor sale of ' || trim_scale(_o.grams / 1000.0) || ' kg',
          _me)
  returning id into _entry;

  -- Buyer pays the total (price plus fee); seller receives the price; the fee is
  -- Luba's. Three lines, and they balance.
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, _buyer_w,  _o.total_ugx, 0),
    (_entry, _seller_w, 0, _o.net_ugx),
    (_entry, public._system_account('fee_revenue'), 0, _o.fee_ugx);

  -- Ownership: seller's reserved grams to buyer's available. Collected first so
  -- the buyer's cost can be recorded against the exact lots received.
  _left := _o.grams;
  for r in
    select lb.lot_id, lb.grams
    from public.lot_balances lb
    join public.stock_lots l on l.id = lb.lot_id
    where lb.owner_kind = 'investor' and lb.owner_id = _o.seller_id
      and lb.hub_id = _l.hub_id and lb.commodity_id = _l.commodity_id and lb.state = 'reserved'
    order by l.received_at, l.lot_number
  loop
    exit when _left = 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, journal_entry_id, reference, created_by)
    values
      (r.lot_id, _o.id, 'investor', _o.seller_id, 'reserved',  -_take, 'market_sell', _entry, _o.id::text, _me),
      (r.lot_id, _o.id, 'investor', _o.buyer_id,  'available',  _take, 'market_buy',  _entry, _o.id::text, _me);
    _alloc := _alloc || jsonb_build_object('lot_id', r.lot_id, 'grams', _take);
    _n := _n + 1;
    _left := _left - _take;
  end loop;
  if _left > 0 then
    raise exception 'Could not move % g of the % g', _o.grams - _left, _o.grams;
  end if;

  -- Buyer's cost: what they paid, per kg, split across the lots received. Rounded
  -- per lot, which can differ by a shilling from the gross; the buyer's cost basis
  -- is their own money either way, so it is recorded as actually paid.
  begin
    for _i in 0 .. _n - 1 loop
      _lot := (_alloc -> _i ->> 'lot_id')::uuid;
      _lg  := (_alloc -> _i ->> 'grams')::bigint;
      insert into public.lot_costs
        (lot_id, commodity_id, investor_id, journal_entry_id, grams_acquired, cost_ugx_per_kg, cost_ugx)
      values
        (_lot, _l.commodity_id, _o.buyer_id, _entry, _lg, _o.price_per_kg,
         (_lg * _o.price_per_kg + 500) / 1000);
    end loop;
  exception when check_violation then
    -- A zero-cost lot (price rounds to nothing on a tiny quantity) cannot be
    -- recorded; the holding then shows "cost not recorded", which is honest,
    -- rather than a fabricated one-shilling cost.
    null;
  end;

  -- Seller's cost leaves with the grams, oldest purchase first.
  _left := _o.grams;
  for r in
    select c.lot_id, c.grams_available
    from (
      select lc.lot_id,
             sum(lc.grams_acquired) - coalesce((
               select sum(m.grams) from public.lot_cost_movements m
               where m.lot_id = lc.lot_id and m.investor_id = _o.seller_id and m.grams > 0
             ), 0) as grams_available,
             min(lc.acquired_at) as first_at
      from public.lot_costs lc
      where lc.investor_id = _o.seller_id and lc.commodity_id = _l.commodity_id
      group by lc.lot_id
    ) c
    join public.stock_lots l on l.id = c.lot_id
    where c.grams_available > 0
    order by c.first_at, l.lot_number
  loop
    exit when _left = 0;
    _take := least(_left, r.grams_available);
    perform public._release_lot_cost(r.lot_id, _o.seller_id, _take,
                                     'market_sell', _entry, _o.id::text);
    _left := _left - _take;
  end loop;

  update public.listing_offers
     set status = 'accepted', decided_at = now(), journal_entry_id = _entry
   where id = _o.id;
  update public.marketplace_listings set status = 'sold' where id = _l.id;

  -- A buyer may offer for part of a listing. The listing is closed either way, so
  -- the part that was not bought has to go back to the seller now: nothing later
  -- (cancel, expiry) looks at a sold listing, and the seller was told on screen
  -- that anything not sold stays theirs. Only this listing's remainder is released;
  -- the seller's other listings keep their own reservations.
  _rem := _l.grams - _o.grams;
  if _rem > 0 then
    if public._release_listing_reservation(_l.id, _rem,
         'Sale accepted; unsold produce returned to the seller', _me) < _rem then
      raise exception 'Could not release the unsold % g of listing %', _rem, _l.id;
    end if;
  end if;
  -- Any other pending offer on this listing is now moot.
  update public.listing_offers set status = 'superseded', decided_at = now()
   where listing_id = _l.id and status = 'pending' and id <> _o.id;

  return _entry;
end;
$$;


-- ---------------------------------------------------------------------
-- 1c. Release what earlier partial sales left stuck
-- ---------------------------------------------------------------------
-- A sold listing whose accepted offer was smaller than the listing, and that has
-- no release movement of its own, is stranded. cancel_listing and expire_listings
-- never touch a sold listing, so the absence of a negative `reserved` movement
-- against it is a reliable marker, and writing one makes a second run a no-op.
-- It is capped at what the seller still has reserved, and says so if that is less.
create or replace function public._release_stranded_listing_remainders()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _n    integer := 0;
  _got  bigint;
  r     record;
begin
  for r in
    select l.id, l.grams - o.grams as remainder
    from public.marketplace_listings l
    join public.listing_offers o on o.listing_id = l.id and o.status = 'accepted'
    where l.status = 'sold'
      and o.grams < l.grams
      and not exists (
        select 1 from public.lot_movements m
        where m.reference = l.id::text and m.state = 'reserved' and m.grams < 0)
    order by l.created_at
  loop
    _got := public._release_listing_reservation(
      r.id, r.remainder, 'Earlier partial sale; unsold produce returned to the seller', null);
    if _got < r.remainder then
      raise notice 'Listing %: released % g of the % g left unsold; the seller has no more reserved',
        r.id, _got, r.remainder;
    end if;
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;
revoke execute on function public._release_stranded_listing_remainders()
  from public, anon, authenticated;

select public._release_stranded_listing_remainders();

-- ---------------------------------------------------------------------
-- 2. Messages for offers
-- ---------------------------------------------------------------------
-- Same pattern as collections and trades: an AFTER trigger queues the messages in
-- the transaction that changed the offer, keyed per event so a retry cannot send
-- twice. A withdrawal is not announced: the buyer did it themselves.
create or replace function public._notify_listing_offer()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  _commodity text;
  _buyer     text;
  _ref       text;
begin
  select c.name into _commodity
    from public.marketplace_listings l
    join public.commodities c on c.id = l.commodity_id
   where l.id = new.listing_id;

  if tg_op = 'INSERT' then
    select coalesce(nullif(trim(p.full_name), ''), 'An investor') into _buyer
      from public.profiles p where p.id = new.buyer_id;
    perform public.enqueue_notification(
      new.seller_id, 'market_offer_received',
      jsonb_build_object('commodity', _commodity, 'grams', new.grams,
                         'price_per_kg_ugx', new.price_per_kg, 'net_ugx', new.net_ugx,
                         'buyer', _buyer),
      'listing_offer:' || new.id::text || ':received');

  elsif old.status = 'pending' and new.status = 'accepted' then
    _ref := public.receipt_ref(new.journal_entry_id);
    perform public.enqueue_notification(
      new.buyer_id, 'market_offer_accepted',
      jsonb_build_object('commodity', _commodity, 'grams', new.grams,
                         'price_per_kg_ugx', new.price_per_kg, 'gross_ugx', new.gross_ugx,
                         'fee_ugx', new.fee_ugx, 'total_ugx', new.total_ugx, 'receipt_ref', _ref),
      'listing_offer:' || new.id::text || ':accepted');
    perform public.enqueue_notification(
      new.seller_id, 'market_sale_completed',
      jsonb_build_object('commodity', _commodity, 'grams', new.grams,
                         'price_per_kg_ugx', new.price_per_kg, 'net_ugx', new.net_ugx,
                         'receipt_ref', _ref),
      'listing_offer:' || new.id::text || ':sold');

  elsif old.status = 'pending' and new.status = 'rejected' then
    perform public.enqueue_notification(
      new.buyer_id, 'market_offer_declined',
      jsonb_build_object('commodity', _commodity, 'grams', new.grams),
      'listing_offer:' || new.id::text || ':declined');

  elsif old.status = 'pending' and new.status in ('superseded', 'expired') then
    perform public.enqueue_notification(
      new.buyer_id, 'market_offer_closed',
      jsonb_build_object('commodity', _commodity, 'grams', new.grams),
      'listing_offer:' || new.id::text || ':closed');
  end if;

  return new;
end;
$$;
revoke execute on function public._notify_listing_offer() from public, anon, authenticated;

create trigger listing_offers_notify
  after insert or update of status on public.listing_offers
  for each row execute function public._notify_listing_offer();

-- ---------------------------------------------------------------------
-- 3. Closing a hub: rejected stock still waiting for an outcome blocks it
-- ---------------------------------------------------------------------
create or replace function public._hub_deactivation_blockers(_hub_id uuid)
returns table (blocker text, count bigint)
language sql stable security definer set search_path = '' as $$
  select 'Stock balances (any owner or state)', count(*) from public.lot_balances where hub_id = _hub_id and grams <> 0
  union all select 'Open transfers', count(*) from public.hub_transfers where (source_hub_id = _hub_id or destination_hub_id = _hub_id) and status::text in ('requested','approved','in_transit','partially_received')
  union all select 'Open collections', count(*) from public.collection_requests where hub_id = _hub_id and status::text in ('requested','approved','locked')
  union all select 'Open stocktakes', count(*) from public.stocktake_sessions where hub_id = _hub_id and status::text in ('draft','submitted')
  union all select 'Pending stock losses', count(*) from public.stock_loss_requests where hub_id = _hub_id and status = 'pending'
  union all select 'Open buy-back requests', count(*) from public.buyback_requests where hub_id = _hub_id and status::text in ('open','quoted','matched')
  union all select 'Open buy-back matches', count(*) from public.buyback_matches where hub_id = _hub_id and status::text = 'reserved'
  union all select 'Open marketplace listings', count(*) from public.marketplace_listings where hub_id = _hub_id and status::text in ('active','offer_pending')
  union all select 'Open bulk offers', count(*) from public.bulk_purchase_offers where hub_id = _hub_id and status::text in ('pending','under_review','negotiating','buyer_agreed','accepted')
  union all select 'Unfinished commercial sales', count(*) from public.commercial_sales where hub_id = _hub_id and status in ('draft','confirmed')
  union all select 'Pending staff invitations', count(*) from public.staff_invites where hub_id = _hub_id and status::text in ('pending','approved')
  union all select 'Unpaid farmer payouts', count(*) from public.farmer_payouts where hub_id = _hub_id and status::text in ('requested','approved')
  union all select 'Pending farmer credit requests', count(*) from public.farmer_credit_requests where hub_id = _hub_id and status::text = 'pending'
  union all select 'Pending farmer disbursements', count(*) from public.farmer_disbursement_requests where hub_id = _hub_id and status::text = 'pending'
  union all select 'Unsettled farmer obligations', count(*) from public.farmer_obligations where hub_id = _hub_id and status::text in ('open','partially_settled')
  -- Rejected stock is out of every balance (the rejection zeroes the lot), so the
  -- stock-balance check above cannot see it. Same arithmetic as list_rejected_stock,
  -- without its caller check, so a closure approved by any route still counts it.
  union all select 'Rejected stock awaiting an outcome', count(*) from (
    select m.lot_id
    from public.lot_movements m
    join public.stock_lots l on l.id = m.lot_id
    where l.hub_id = _hub_id and m.movement_type = 'quarantine_reject' and m.grams < 0
    group by m.lot_id
    having sum(-m.grams) > coalesce((
      select sum(d.grams) from public.rejected_stock_dispositions d
      where d.lot_id = m.lot_id and d.disposition <> 'held_pending_dispute'), 0)
  ) rejected
  union all select 'Associated farmers with unsettled balances', count(*) from public.money_accounts a
    where a.account_type = 'farmer_payable' and public._account_balance(a.id) <> 0
      and (exists (select 1 from public.farmers f where f.id = a.farmer_id and f.hub_id = _hub_id)
        or exists (select 1 from public.stock_lots l where l.farmer_id = a.farmer_id and l.hub_id = _hub_id));
$$;
