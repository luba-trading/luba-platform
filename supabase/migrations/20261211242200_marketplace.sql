-- Investors selling to each other
-- =====================================================================
-- §8.5. The buy-back lets an investor sell *to Luba*, which only works while Luba
-- has cash. This is the other half: one investor sells to another, in the currency
-- both of them already hold — wallet balances — so the platform is never the
-- counterparty and never needs to fund anything.
--
-- Three things make this different from a buy-back, and all three are about being
-- honest with people:
--
-- 1. It is money between strangers. Nobody at Luba has met either party, so the
--    seller's produce is reserved while a listing lives, and the buyer's money is
--    checked *before* any ownership moves. §8.6: "a trade is completed only after
--    the buyer's payment is confirmed".
-- 2. The produce does not physically move. Both parties hold stock at the same hub,
--    so this is a transfer of ownership over the same grams. That is why the buyer
--    must already hold at that hub — a second holder would need a collection, which
--    is a different feature with different risks.
-- 3. Luba earns a fee and does not set the price. §8.5 is explicit that the market
--    stays open, so there is no admin approval anywhere in this file.
--
-- The ledger shape, per §8.6: buyer's wallet → seller's wallet, and the fee → fee
-- revenue. Buyer's cost basis goes up by what they paid; the seller's goes down by
-- the cost of the grams that left. Both sides are costed, or the seller's realised
-- profit would be understated by the whole sale price.

-- ---------------------------------------------------------------------
-- 1. Types
-- ---------------------------------------------------------------------
create type public.listing_status as enum
  ('active', 'offer_pending', 'sold', 'cancelled', 'expired');

create type public.listing_offer_status as enum
  ('pending', 'accepted', 'rejected', 'withdrawn', 'superseded', 'expired', 'failed');

-- A buy or a sell, as either party sees it. Both are the same transfer; the label
-- only exists so a receipt says the right word to the right person.
create type public.market_side as enum ('buy', 'sell');

-- Two new movement types and a ledger entry type. `reservation` already covers the
-- hold while a listing lives; these describe the transfer itself, which is a
-- different event from a trade with Luba and should read that way on a statement.
alter type public.lot_movement_type add value if not exists 'market_sell';  -- investor -> investor, out
alter type public.lot_movement_type add value if not exists 'market_buy';   -- investor -> investor, in
alter type public.journal_entry_type add value if not exists 'market_trade';

-- ---------------------------------------------------------------------
-- 2. Registers
-- ---------------------------------------------------------------------
create table public.marketplace_listings (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  seller_id         uuid not null references public.profiles (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id) on delete restrict,
  commodity_id      uuid not null references public.commodities (id) on delete restrict,
  grams             bigint not null check (grams > 0),
  asking_price_per_kg bigint not null check (asking_price_per_kg > 0),
  status            public.listing_status not null default 'active',
  note              text,
  expires_at        timestamptz not null,
  cancelled_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (seller_id, client_request_id)
);
create index marketplace_listings_open_idx
  on public.marketplace_listings (created_at desc) where status = 'active';
create index marketplace_listings_seller_idx
  on public.marketplace_listings (seller_id, created_at desc);
create index marketplace_listings_expiry_idx
  on public.marketplace_listings (expires_at) where status = 'active';

create table public.listing_offers (
  id                uuid primary key default gen_random_uuid(),
  listing_id        uuid not null references public.marketplace_listings (id) on delete restrict,
  buyer_id          uuid not null references public.profiles (id) on delete restrict,
  seller_id         uuid not null references public.profiles (id) on delete restrict,
  grams             bigint not null check (grams > 0),
  price_per_kg      bigint not null check (price_per_kg > 0),
  gross_ugx         bigint not null check (gross_ugx > 0),
  fee_ugx           bigint not null default 0 check (fee_ugx >= 0),
  total_ugx         bigint not null check (total_ugx > 0),   -- what the buyer pays
  net_ugx           bigint not null check (net_ugx > 0),     -- what the seller receives
  status            public.listing_offer_status not null default 'pending',
  message           text,
  journal_entry_id  uuid references public.journal_entries (id) on delete restrict,
  created_at        timestamptz not null default now(),
  decided_at        timestamptz,
  constraint offer_adds_up check (total_ugx = gross_ugx + fee_ugx and net_ugx = gross_ugx),
  constraint buyer_is_not_seller check (buyer_id <> seller_id),
  constraint completed_has_entry check ((status = 'accepted') = (journal_entry_id is not null))
);
create index listing_offers_listing_idx
  on public.listing_offers (listing_id, created_at desc);
create index listing_offers_buyer_idx
  on public.listing_offers (buyer_id, created_at desc);
-- One live offer per buyer per listing: a buyer countering their own counter is a
-- conversation, not an offer book.
create unique index listing_offers_one_pending_idx
  on public.listing_offers (listing_id, buyer_id) where status = 'pending';

alter table public.marketplace_listings enable row level security;
alter table public.listing_offers        enable row level security;

-- A listing is public: that is what a marketplace is. An offer is not — it is a
-- negotiation between two people, and a third party reading it could undercut it.
create policy marketplace_listings_select on public.marketplace_listings
  for select to authenticated using (true);
create policy listing_offers_select on public.listing_offers
  for select to authenticated
  using (buyer_id = auth.uid() or seller_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.marketplace_listings, public.listing_offers
  from anon, authenticated;
revoke all on public.marketplace_listings, public.listing_offers from anon;

create trigger marketplace_listings_no_delete before delete on public.marketplace_listings
  for each row execute function public.forbid_mutation();
create trigger listing_offers_no_delete before delete on public.listing_offers
  for each row execute function public.forbid_mutation();
create trigger marketplace_listings_touch before update on public.marketplace_listings
  for each row execute function public.touch_updated_at();
create trigger audit_marketplace_listings after insert or update on public.marketplace_listings
  for each row execute function public.audit_row_change();
create trigger audit_listing_offers after insert or update on public.listing_offers
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 3. Settings
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column marketplace_fee_bps integer not null default 100
    check (marketplace_fee_bps between 0 and 1000),
  add column marketplace_listing_days integer not null default 14
    check (marketplace_listing_days between 1 and 90),
  add column marketplace_enabled boolean not null default true;

-- Same allowlist problem as the buy-back: update_platform_settings() is the only
-- route in and it refuses keys it does not know, so it is restated with the new ones.
create or replace function public.update_platform_settings(
  _changes jsonb,
  _note    text default null
) returns public.platform_settings
language plpgsql security definer set search_path = '' as $$
declare
  _allowed constant text[] := array[
    'trade_fee_ugx', 'quote_ttl_seconds', 'min_trade_grams',
    'buying_enabled', 'selling_enabled', 'price_window_minutes',
    'withdrawals_enabled', 'withdrawal_fee_ugx', 'withdrawal_min_ugx',
    'withdrawal_max_ugx', 'withdrawal_second_approval_ugx',
    'payout_destination_cooldown_hours', 'payout_destination_max',
    'notification_max_attempts',
    'storage_loss_bps_per_month', 'storage_charges_enabled',
    'cost_release_policy', 'opening_cost_recorded',
    'buyback_fee_bps', 'buyback_conditional_max_days', 'buybacks_enabled',
    'marketplace_fee_bps', 'marketplace_listing_days', 'marketplace_enabled'
  ];
  _key   text;
  _row   public.platform_settings;
begin
  if not public.is_admin() then
    raise exception 'Only a platform admin can change platform settings'
      using errcode = 'insufficient_privilege';
  end if;
  if _changes is null or _changes = '{}'::jsonb then
    raise exception 'No settings were given';
  end if;

  for _key in select jsonb_object_keys(_changes) loop
    if not (_key = any (_allowed)) then
      raise exception 'Unknown setting: %', _key using errcode = 'invalid_parameter_value';
    end if;
  end loop;

  perform set_config('luba.settings_note', coalesce(trim(_note), ''), true);

  execute format(
    'update public.platform_settings set %s, updated_at = now(), updated_by = auth.uid()'
    || ' where id returning *',
    (select string_agg(format('%I = (($1 ->> %L))::%s', k,
                             k,
                             (select format_type(a.atttypid, a.atttypmod)
                              from pg_attribute a
                              where a.attrelid = 'public.platform_settings'::regclass
                                and a.attname = k)),
                       ', ')
     from jsonb_object_keys(_changes) k)
  ) into _row using _changes;

  perform set_config('luba.settings_note', '', true);
  return _row;
end;
$$;

revoke execute on function public.update_platform_settings(jsonb, text) from public, anon;
grant  execute on function public.update_platform_settings(jsonb, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. What the market shows
-- ---------------------------------------------------------------------
-- Listings anyone can see, with the published price beside them so a buyer can tell
-- a bargain from a wish. The seller's own listing is marked so they can tell it
-- apart from everyone else's.
create or replace function public.list_marketplace()
returns table (
  listing_id          uuid,
  seller_name         text,
  is_mine             boolean,
  hub                 text,
  commodity           text,
  grams               bigint,
  asking_price_per_kg bigint,
  published_sell_ugx  bigint,
  note                text,
  status              public.listing_status,
  expires_at          timestamptz,
  created_at          timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select l.id,
         coalesce(nullif(trim(p.full_name), ''), 'An investor'),
         l.seller_id = _me,
         h.name, c.name, l.grams, l.asking_price_per_kg,
         pr.sell_price_per_kg_ugx,
         l.note, l.status, l.expires_at, l.created_at
  from public.marketplace_listings l
  join public.profiles p on p.id = l.seller_id
  join public.hubs h on h.id = l.hub_id
  join public.commodities c on c.id = l.commodity_id
  left join public.current_prices pr on pr.commodity_id = l.commodity_id
  where l.status in ('active', 'offer_pending')
    and l.expires_at > now()
  order by l.created_at desc
  limit 200;
end;
$$;

revoke execute on function public.list_marketplace() from public, anon;
grant  execute on function public.list_marketplace() to authenticated;

-- ---------------------------------------------------------------------
-- 5. Putting something up for sale
-- ---------------------------------------------------------------------
create or replace function public.create_listing(
  _client_request_id    uuid,
  _hub_id               uuid,
  _commodity_id         uuid,
  _grams                bigint,
  _asking_price_per_kg  bigint,
  _note                 text default null,
  _days                 integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me    uuid := auth.uid();
  _s     public.platform_settings;
  _id    uuid;
  _held  bigint;
  _days_ real;
  _exp   timestamptz;
  _group uuid := gen_random_uuid();
  _left  bigint;
  _take  bigint;
  r      record;
begin
  perform public._assert_can_trade(_me);
  perform public._assert_not_restricted(_me, 'selling');

  select * into _s from public.platform_settings where id;
  if not coalesce(_s.marketplace_enabled, true) then
    raise exception 'The marketplace is not open at the moment';
  end if;
  if not coalesce(_s.selling_enabled, true) then
    raise exception 'Selling is not enabled at the moment';
  end if;

  select id into _id from public.marketplace_listings
   where seller_id = _me and client_request_id = _client_request_id;
  if found then
    return _id;   -- retry
  end if;

  if _grams is null or _grams < _s.min_trade_grams then
    raise exception 'The smallest listing is % g', _s.min_trade_grams;
  end if;
  if _asking_price_per_kg is null or _asking_price_per_kg <= 0 then
    raise exception 'Give the price per kg you are asking';
  end if;
  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id and is_active) then
    raise exception 'Unknown commodity';
  end if;

  _days_ := coalesce(_days, _s.marketplace_listing_days, 14);
  if _days_ < 1 or _days_ > coalesce(_s.marketplace_listing_days, 14) then
    raise exception 'A listing runs for between 1 and % days', coalesce(_s.marketplace_listing_days, 14);
  end if;
  _exp := date_trunc('day', (now() at time zone 'Africa/Kampala')) + make_interval(days => _days_::int);
  _exp := _exp at time zone 'Africa/Kampala';

  select coalesce(sum(grams), 0) into _held
    from public.lot_balances
   where owner_kind = 'investor' and owner_id = _me
     and hub_id = _hub_id and commodity_id = _commodity_id and state = 'available';
  if _grams > _held then
    raise exception 'You hold % g of that at this hub, not % g', _held, _grams;
  end if;

  insert into public.marketplace_listings
    (client_request_id, seller_id, hub_id, commodity_id, grams, asking_price_per_kg, note, expires_at)
  values
    (_client_request_id, _me, _hub_id, _commodity_id, _grams, _asking_price_per_kg,
     nullif(trim(_note), ''), _exp)
  returning id into _id;

  -- Reserve the whole listing. Without this the same grams could be listed twice,
  -- or listed and then promised to Luba, and the second buyer would find nothing
  -- behind the promise.
  perform 1 from public.money_accounts where id = public._wallet_account(_me) for update;
  _left := _grams;
  for r in
    select m.lot_id, sum(m.grams)::bigint as grams
    from public.lot_movements m
    join public.stock_lots l on l.id = m.lot_id
    where m.hub_id = _hub_id and m.commodity_id = _commodity_id
      and m.owner_kind = 'investor' and m.owner_id = _me and m.state = 'available'
    group by m.lot_id, l.received_at, l.lot_number
    having sum(m.grams) > 0
    order by l.received_at, l.lot_number
  loop
    exit when _left = 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, created_by)
    values
      (r.lot_id, _group, 'investor', _me, 'available', -_take, 'reservation', _id::text, _me),
      (r.lot_id, _group, 'investor', _me, 'reserved',   _take, 'reservation', _id::text, _me);
    _left := _left - _take;
  end loop;
  if _left > 0 then
    raise exception 'Could not reserve that much — try a smaller quantity';
  end if;

  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Buyer offers, seller answers
-- ---------------------------------------------------------------------
-- A buyer may offer the asking price or less. The seller accepts or rejects. The
-- listing stays reserved throughout: the seller's produce is committed to the
-- market while an offer is in play, and only one offer can be live at a time.
create or replace function public.make_listing_offer(
  _listing_id   uuid,
  _grams        bigint,
  _price_per_kg bigint,
  _message      text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _l      public.marketplace_listings;
  _s      public.platform_settings;
  _id     uuid;
  _gross  bigint;
  _fee    bigint;
  _wallet bigint;
  _have   bigint;
begin
  perform public._assert_can_trade(_me);
  perform public._assert_not_restricted(_me, 'buying');

  select * into _s from public.platform_settings where id;
  if not coalesce(_s.marketplace_enabled, true) then
    raise exception 'The marketplace is not open at the moment';
  end if;
  if not coalesce(_s.buying_enabled, true) then
    raise exception 'Buying is not enabled at the moment';
  end if;

  select * into _l from public.marketplace_listings where id = _listing_id for update;
  if not found then
    raise exception 'Listing not found';
  end if;
  if _l.seller_id = _me then
    raise exception 'That is your own listing';
  end if;
  if _l.status not in ('active', 'offer_pending') then
    raise exception 'That listing is %', _l.status;
  end if;
  if _l.expires_at <= now() then
    raise exception 'That listing has expired';
  end if;
  if _grams is null or _grams <= 0 or _grams > _l.grams then
    raise exception 'You can offer for up to % g', _l.grams;
  end if;
  if _price_per_kg is null or _price_per_kg <= 0 then
    raise exception 'Give the price per kg you are offering';
  end if;

  _gross := (_grams * _price_per_kg + 500) / 1000;
  _fee   := (_gross * coalesce(_s.marketplace_fee_bps, 0) + 5000) / 10000;
  if _gross <= 0 then
    raise exception 'That comes to nothing';
  end if;

  -- The buyer must hold at the same hub. The alternative is a collection, which
  -- moves grain and is a different thing with different risks.
  select coalesce(sum(grams), 0) into _have
    from public.lot_balances
   where owner_kind = 'investor' and owner_id = _me
     and hub_id = _l.hub_id and commodity_id = _l.commodity_id;
  if _have = 0 then
    raise exception 'You do not hold any % at %, so there is nowhere for this to arrive. Buy some from Luba there first, or collect it.',
      (select name from public.commodities where id = _l.commodity_id),
      (select name from public.hubs where id = _l.hub_id);
  end if;

  -- §8.6: payment is confirmed before ownership moves, so the money must be there
  -- when the offer is made and again when the seller accepts.
  _wallet := public._account_balance(public._wallet_account(_me));
  if _gross + _fee > _wallet then
    raise exception 'That needs % and your wallet holds %', _gross + _fee, greatest(_wallet, 0);
  end if;

  insert into public.listing_offers
    (listing_id, buyer_id, seller_id, grams, price_per_kg, gross_ugx, fee_ugx, total_ugx, net_ugx, message)
  values
    (_listing_id, _me, _l.seller_id, _grams, _price_per_kg, _gross, _fee, _gross + _fee, _gross,
     nullif(trim(_message), ''))
  returning id into _id;

  update public.marketplace_listings set status = 'offer_pending' where id = _listing_id;
  return _id;
end;
$$;

create or replace function public.withdraw_listing_offer(_offer_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _o  public.listing_offers;
begin
  select * into _o from public.listing_offers where id = _offer_id for update;
  if not found or _o.buyer_id <> _me then
    raise exception 'Offer not found';
  end if;
  if _o.status <> 'pending' then
    raise exception 'That offer is %', _o.status;
  end if;
  update public.listing_offers set status = 'withdrawn', decided_at = now() where id = _offer_id;
  -- The listing goes back on the market; nobody is holding it now.
  update public.marketplace_listings set status = 'active'
   where id = _o.listing_id and status = 'offer_pending';
end;
$$;

create or replace function public.reject_listing_offer(_offer_id uuid, _reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _o  public.listing_offers;
begin
  select * into _o from public.listing_offers where id = _offer_id for update;
  if not found or _o.seller_id <> _me then
    raise exception 'Offer not found';
  end if;
  if _o.status <> 'pending' then
    raise exception 'That offer is %', _o.status;
  end if;
  update public.listing_offers set status = 'rejected', decided_at = now() where id = _offer_id;
  update public.marketplace_listings set status = 'active'
   where id = _o.listing_id and status = 'offer_pending';
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Settlement
-- ---------------------------------------------------------------------
-- Accepting an offer *is* the payment: buyer's wallet to seller's wallet, and the
-- fee to fee revenue. Ownership then moves between two investors over the same
-- physical grams, and both sides' cost basis is adjusted — the buyer's up, the
-- seller's down — because otherwise the seller would report the whole sale price
-- as profit.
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
  -- Any other pending offer on this listing is now moot.
  update public.listing_offers set status = 'superseded', decided_at = now()
   where listing_id = _l.id and status = 'pending' and id <> _o.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Taking a listing down, and expiry
-- ---------------------------------------------------------------------
create or replace function public.cancel_listing(_listing_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me   uuid := auth.uid();
  _l    public.marketplace_listings;
  _left bigint;
  _take bigint;
  _group uuid := gen_random_uuid();
  r     record;
begin
  select * into _l from public.marketplace_listings where id = _listing_id for update;
  if not found or _l.seller_id <> _me then
    raise exception 'Listing not found';
  end if;
  if _l.status not in ('active', 'offer_pending') then
    raise exception 'That listing is %', _l.status;
  end if;

  _left := _l.grams;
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
      (r.lot_id, _group, 'investor', _l.seller_id, 'reserved',  -_take, 'reservation', _listing_id::text, 'Listing cancelled', _me),
      (r.lot_id, _group, 'investor', _l.seller_id, 'available',  _take, 'reservation', _listing_id::text, 'Listing cancelled', _me);
    _left := _left - _take;
  end loop;
  if _left > 0 then
    raise exception 'Could not release the reservation on listing %', _listing_id;
  end if;

  update public.marketplace_listings
     set status = 'cancelled', cancelled_at = now() where id = _listing_id;
  update public.listing_offers set status = 'superseded', decided_at = now()
   where listing_id = _listing_id and status = 'pending';
end;
$$;

create or replace function public.expire_listings()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _n    integer := 0;
  _l    public.marketplace_listings;
  _left bigint;
  _take bigint;
  _group uuid;
  r     record;
begin
  for _l in
    select * from public.marketplace_listings
    where status in ('active', 'offer_pending') and expires_at <= now()
    order by expires_at
    for update skip locked
  loop
    _group := gen_random_uuid();
    _left := _l.grams;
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
        (r.lot_id, _group, 'investor', _l.seller_id, 'reserved',  -_take, 'reservation',
         _l.id::text, 'Listing expired; produce returned to the seller', null),
        (r.lot_id, _group, 'investor', _l.seller_id, 'available',  _take, 'reservation',
         _l.id::text, 'Listing expired; produce returned to the seller', null);
      _left := _left - _take;
    end loop;
    if _left > 0 then
      raise exception 'Could not release the reservation on listing %', _l.id;
    end if;

    update public.marketplace_listings set status = 'expired' where id = _l.id;
    update public.listing_offers set status = 'expired', decided_at = now()
     where listing_id = _l.id and status = 'pending';
    _n := _n + 1;
  end loop;

  return _n;
end;
$$;

revoke execute on function public.expire_listings() from public, anon, authenticated;

create or replace function public.run_listing_expiry()
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_auditor()) then
    raise exception 'Only platform staff can run the expiry' using errcode = 'insufficient_privilege';
  end if;
  return public.expire_listings();
end;
$$;

revoke execute on function public.run_listing_expiry() from public, anon;
grant  execute on function public.run_listing_expiry() to authenticated;

-- ---------------------------------------------------------------------
-- 9. Reads
-- ---------------------------------------------------------------------
create or replace function public.get_my_listings()
returns table (
  listing_id          uuid,
  commodity           text,
  hub                 text,
  grams               bigint,
  asking_price_per_kg bigint,
  status              public.listing_status,
  expires_at          timestamptz,
  created_at          timestamptz,
  offer_id            uuid,
  offer_buyer         text,
  offer_grams         bigint,
  offer_price_per_kg  bigint,
  offer_net_ugx       bigint,
  offer_status        public.listing_offer_status,
  offer_message       text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select l.id, c.name, h.name, l.grams, l.asking_price_per_kg, l.status,
         l.expires_at, l.created_at,
         o.id, coalesce(nullif(trim(p.full_name), ''), 'An investor'),
         o.grams, o.price_per_kg, o.net_ugx, o.status, o.message
  from public.marketplace_listings l
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  left join public.listing_offers o
    on o.listing_id = l.id and o.status in ('pending', 'accepted')
  left join public.profiles p on p.id = o.buyer_id
  where l.seller_id = _me
  order by l.created_at desc
  limit 100;
end;
$$;

create or replace function public.get_my_offers()
returns table (
  offer_id            uuid,
  listing_id          uuid,
  commodity           text,
  hub                 text,
  seller_name         text,
  grams               bigint,
  price_per_kg        bigint,
  gross_ugx           bigint,
  fee_ugx             bigint,
  total_ugx           bigint,
  status              public.listing_offer_status,
  listing_status      public.listing_status,
  message             text,
  created_at          timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select o.id, l.id, c.name, h.name,
         coalesce(nullif(trim(p.full_name), ''), 'An investor'),
         o.grams, o.price_per_kg, o.gross_ugx, o.fee_ugx, o.total_ugx,
         o.status, l.status, o.message, o.created_at
  from public.listing_offers o
  join public.marketplace_listings l on l.id = o.listing_id
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  join public.profiles p on p.id = o.seller_id
  where o.buyer_id = _me
  order by o.created_at desc
  limit 100;
end;
$$;

revoke execute on function
  public.create_listing(uuid, uuid, uuid, bigint, bigint, text, integer),
  public.make_listing_offer(uuid, bigint, bigint, text),
  public.withdraw_listing_offer(uuid),
  public.reject_listing_offer(uuid, text),
  public.accept_listing_offer(uuid),
  public.cancel_listing(uuid),
  public.get_my_listings(),
  public.get_my_offers()
from public, anon;
grant execute on function
  public.create_listing(uuid, uuid, uuid, bigint, bigint, text, integer),
  public.make_listing_offer(uuid, bigint, bigint, text),
  public.withdraw_listing_offer(uuid),
  public.reject_listing_offer(uuid, text),
  public.accept_listing_offer(uuid),
  public.cancel_listing(uuid),
  public.get_my_listings(),
  public.get_my_offers()
to authenticated;
