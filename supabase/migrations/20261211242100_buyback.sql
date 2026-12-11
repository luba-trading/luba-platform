-- Buying produce back from investors
-- =====================================================================
-- An investor can sell to Luba today only at the published price, in a 60-second
-- window, one trade at a time. There is no way for Luba to say "we will buy back
-- 200 kg of your maize at 1,900/kg by Friday", which is what §8 of the business
-- decisions describes and what makes the platform a place people are willing to
-- hold stock.
--
-- Two halves, and the second one is what keeps Luba honest:
--
--   FUNDED       Luba offers a firm price and quantity. The investor accepts, the
--                money moves immediately, ownership transfers. Luba can only
--                offer what it can actually pay for — `platform_trading` cash on
--                hand, minus everything already promised to other settlements.
--
--   CONDITIONAL  Luba is not yet funded but wants the stock. It offers a price
--                and a deadline. The investor accepts and the produce is
--                reserved; if the deadline passes without a completed payment,
--                the arrangement expires, the reservation is released, and the
--                produce is the investor's again, available to sell.
--
-- §8.2 is explicit that the platform "must not create an unconditional or
-- unfunded purchase obligation". So a conditional arrangement is always
-- time-bound, always expirable, and never a promise: it is an expiry date on an
-- offer, not a debt. `expire_buyback_matches()` enforces that, and is scheduled.
--
-- What is deliberately NOT here: an investor asking Luba for a price. The
-- investor asks for a buy-back at *their* asking price; an admin can quote a
-- different one, which the investor then accepts or declines. Nothing binds
-- Luba until an admin has agreed a price, so nobody can unilaterally create an
-- obligation — the guard run as the platform, not as the requester.

-- ---------------------------------------------------------------------
-- 1. Types and tables
-- ---------------------------------------------------------------------
-- The quote status lives in its own type: a later round adds investor-to-investor
-- listings, which need their own states, and extending an enum is a one-line
-- migration while changing one that also means "a listing" is not.
-- What the investor needs: money now, or a date they can live with. Kept on the
-- request because it is the investor's own statement, and an admin who ignores
-- it should be doing so knowingly.
create type public.buyback_arrangement_pref as enum ('funded', 'conditional');

create type public.buyback_match_status as enum ('reserved', 'settled', 'declined', 'expired');

create type public.buyback_request_status as enum ('open', 'quoted', 'matched', 'completed', 'withdrawn', 'expired');

-- An investor asking Luba to buy a quantity of something they hold.
create table public.buyback_requests (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id) on delete restrict,
  commodity_id      uuid not null references public.commodities (id) on delete restrict,
  grams             bigint not null check (grams > 0),
  asking_price_per_kg bigint not null check (asking_price_per_kg > 0),
  -- What the investor wants: money now, or a date they can live with.
  wants             public.buyback_arrangement_pref not null,
  note              text,
  status            public.buyback_request_status not null default 'open',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (investor_id, client_request_id)
);
create index buyback_requests_open_idx
  on public.buyback_requests (created_at) where status in ('open', 'quoted');

-- The arrangement: a price, a quantity and — when money is not there yet — a
-- deadline. This is the row a settlement or an expiry acts on.
create table public.buyback_matches (
  id                uuid primary key default gen_random_uuid(),
  request_id        uuid not null references public.buyback_requests (id) on delete restrict,
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id) on delete restrict,
  commodity_id      uuid not null references public.commodities (id) on delete restrict,
  grams             bigint not null check (grams > 0),
  price_per_kg      bigint not null check (price_per_kg > 0),
  gross_ugx         bigint not null check (gross_ugx > 0),
  fee_ugx           bigint not null default 0 check (fee_ugx >= 0),
  net_ugx           bigint not null check (net_ugx > 0),
  funded            boolean not null,
  due_at            timestamptz,          -- null when funded: nothing to wait for
  status            public.buyback_match_status not null default 'reserved',
  reserved_at       timestamptz not null default now(),
  settled_at        timestamptz,
  expired_at        timestamptz,
  journal_entry_id  uuid references public.journal_entries (id) on delete restrict,
  accepted_by       uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),

  -- A conditional arrangement always has a deadline, and a funded one never
  -- does. Without this a conditional row could sit forever and quietly become
  -- the unfunded obligation §8.2 forbids.
  constraint funded_has_no_deadline check ((funded) = (due_at is null)),
  constraint settled_has_entry check ((status = 'settled') = (journal_entry_id is not null)),
  constraint net_is_gross_less_fee check (net_ugx = gross_ugx - fee_ugx)
);
create index buyback_matches_due_idx
  on public.buyback_matches (due_at) where status = 'reserved' and funded = false;
create index buyback_matches_investor_idx
  on public.buyback_matches (investor_id, created_at desc);

alter table public.buyback_requests enable row level security;
alter table public.buyback_matches  enable row level security;

-- An investor sees their own; staff and auditors see all. Nobody writes from a
-- client: every change goes through a function.
create policy buyback_requests_select on public.buyback_requests for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
create policy buyback_matches_select on public.buyback_matches for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.buyback_requests, public.buyback_matches
  from anon, authenticated;
revoke all on public.buyback_requests, public.buyback_matches from anon;

create trigger buyback_requests_no_delete before delete on public.buyback_requests
  for each row execute function public.forbid_mutation();
create trigger buyback_matches_no_delete before delete on public.buyback_matches
  for each row execute function public.forbid_mutation();
create trigger buyback_requests_touch before update on public.buyback_requests
  for each row execute function public.touch_updated_at();
create trigger audit_buyback_requests after insert or update on public.buyback_requests
  for each row execute function public.audit_row_change();
create trigger audit_buyback_matches after insert or update on public.buyback_matches
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 2. Settings
-- ---------------------------------------------------------------------
-- The fee on a buy-back is a percentage of the sale, not the flat trade fee.
-- The flat fee is fine at the sizes the trade screen deals in but it is disastrous
-- on a smallholding: 1 kg of maize at UGX 1,050 against a flat UGX 1,000 fee is a
-- 95% charge. Default 0 — a buy-back is the platform buying, and charging the
-- investor for being bought from is a commercial decision nobody has made yet.
alter table public.platform_settings
  add column buyback_fee_bps integer not null default 0
    check (buyback_fee_bps between 0 and 1000),
  add column buyback_conditional_max_days integer not null default 14
    check (buyback_conditional_max_days between 1 and 90),
  add column buybacks_enabled boolean not null default true;

-- The allowlist is the only thing that needed changing, and on its own it would
-- not work: this function is the single route to `platform_settings` and it
-- refuses keys it does not know. Re-stated here in full, with the three new keys.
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
    'buyback_fee_bps', 'buyback_conditional_max_days', 'buybacks_enabled'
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
-- 3. How much Luba can actually buy
-- ---------------------------------------------------------------------
-- Cash sitting in platform_trading, less everything already promised. A funded
-- offer is capped by this, which is the "Luba must not buy what it cannot afford"
-- rule made arithmetic instead of a promise in a policy document.
create or replace function public._buyback_available_ugx()
returns bigint
language plpgsql stable security definer set search_path = '' as $$
declare
  _cash    bigint;
  _promised bigint;
begin
  _cash := public._account_balance(public._system_account('platform_trading'));

  -- Conditional arrangements are not paid yet but are spoken for; count them so
  -- two admins cannot promise the same cash twice.
  select coalesce(sum(net_ugx), 0) into _promised
    from public.buyback_matches
   where status = 'reserved';

  return greatest(_cash - _promised, 0);
end;
$$;

revoke execute on function public._buyback_available_ugx() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. The investor asks
-- ---------------------------------------------------------------------
create or replace function public.request_buyback(
  _client_request_id      uuid,
  _hub_id                 uuid,
  _commodity_id           uuid,
  _grams                  bigint,
  _asking_price_per_kg    bigint,
  _wants                  public.buyback_arrangement_pref,
  _note                   text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _s      public.platform_settings;
  _id     uuid;
  _held   bigint;
  _group  uuid := gen_random_uuid();
  _left   bigint;
  _take   bigint;
  r       record;
begin
  perform public._assert_can_trade(_me);
  perform public._assert_not_restricted(_me, 'selling');

  select * into _s from public.platform_settings where id;
  if not coalesce(_s.buybacks_enabled, true) then
    raise exception 'Buy-backs are not available at the moment';
  end if;
  if not coalesce(_s.selling_enabled, true) then
    raise exception 'Selling is not enabled at the moment';
  end if;

  select id into _id from public.buyback_requests
   where investor_id = _me and client_request_id = _client_request_id;
  if found then
    return _id;   -- retry
  end if;

  if _grams is null or _grams < _s.min_trade_grams then
    raise exception 'The smallest buy-back is % g', _s.min_trade_grams;
  end if;
  if _asking_price_per_kg is null or _asking_price_per_kg <= 0 then
    raise exception 'Give the price per kg you are asking';
  end if;
  if _wants is null then
    raise exception 'Say whether you need the money now, or can wait for a date';
  end if;
  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id and is_active) then
    raise exception 'Unknown commodity';
  end if;

  -- Only what they actually hold, and only what nobody else has already claimed.
  select coalesce(sum(grams), 0) into _held
    from public.lot_balances
   where owner_kind = 'investor' and owner_id = _me
     and hub_id = _hub_id and commodity_id = _commodity_id and state = 'available';
  if _grams > _held then
    raise exception 'You hold % g of that at this hub, not % g', _held, _grams;
  end if;

  insert into public.buyback_requests
    (client_request_id, investor_id, hub_id, commodity_id, grams, asking_price_per_kg, wants, note)
  values
    (_client_request_id, _me, _hub_id, _commodity_id, _grams, _asking_price_per_kg, _wants,
     nullif(trim(_note), ''))
  returning id into _id;

  -- Reserve the grams straight away. An investor should not be able to ask twice
  -- for the same produce and end up with two arrangements over it.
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
-- 5. Luba answers
-- ---------------------------------------------------------------------
-- All-or-part: an admin may buy a smaller quantity than was asked for (§8.1).
-- The price is Luba's, and the investor still has to accept it, so quoting is
-- never the same as agreeing.
create or replace function public.quote_buyback(
  _request_id       uuid,
  _grams            bigint,
  _price_per_kg     bigint,
  _funded           boolean,
  _days_to_settle   integer default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _r      public.buyback_requests;
  _s      public.platform_settings;
  _match  uuid;
  _gross  bigint;
  _fee    bigint;
  _due    timestamptz;
  _left   bigint;
  _take   bigint;
  _group  uuid := gen_random_uuid();
  _reserved bigint;
  r       record;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can quote a buy-back' using errcode = 'insufficient_privilege';
  end if;

  _s := null;
  select * into _s from public.platform_settings where id;

  select * into _r from public.buyback_requests where id = _request_id for update;
  if not found then
    raise exception 'Buy-back request not found';
  end if;
  if _r.status <> 'open' then
    raise exception 'That request is already %', _r.status;
  end if;
  if _grams is null or _grams <= 0 or _grams > _r.grams then
    raise exception 'The investor asked for up to % g', _r.grams;
  end if;
  if _price_per_kg is null or _price_per_kg <= 0 then
    raise exception 'Give a price per kg';
  end if;

  _gross := (_grams * _price_per_kg + 500) / 1000;
  _fee   := (_gross * coalesce(_s.buyback_fee_bps, 0) + 5000) / 10000;
  if _gross - _fee <= 0 then
    raise exception 'That comes to nothing after the fee';
  end if;

  if _funded then
    if _days_to_settle is not null then
      raise exception 'A funded buy-back settles immediately, so it has no deadline';
    end if;
    if _gross > public._buyback_available_ugx() then
      raise exception 'Luba can fund % right now, not %. Quote a conditional buy-back, or a smaller quantity',
        public._buyback_available_ugx(), _gross;
    end if;
    _due := null;
  else
    if _days_to_settle is null or _days_to_settle < 1 or _days_to_settle > coalesce(_s.buyback_conditional_max_days, 14) then
      raise exception 'A conditional buy-back needs a deadline of between 1 and % days',
        coalesce(_s.buyback_conditional_max_days, 14);
    end if;
    _due := (now() at time zone 'Africa/Kampala')::date + _days_to_settle;
    _due := _due at time zone 'Africa/Kampala';
  end if;

  -- The reservation was taken for the full request; put back what Luba is not
  -- buying, so the investor can sell it elsewhere in the meantime.
  select coalesce(sum(grams), 0) into _reserved
    from public.lot_balances
   where owner_kind = 'investor' and owner_id = _r.investor_id
     and hub_id = _r.hub_id and commodity_id = _r.commodity_id and state = 'reserved';
  if _reserved <> _r.grams then
    raise exception 'The reservation no longer matches the request (% g reserved, % g asked)',
      _reserved, _r.grams;
  end if;
  _left := _r.grams - _grams;
  if _left > 0 then
    for r in
      select lb.lot_id, lb.grams
      from public.lot_balances lb
      join public.stock_lots l on l.id = lb.lot_id
      where lb.owner_kind = 'investor' and lb.owner_id = _r.investor_id
        and lb.hub_id = _r.hub_id and lb.commodity_id = _r.commodity_id and lb.state = 'reserved'
      order by l.received_at desc, l.lot_number desc
    loop
      exit when _left = 0;
      _take := least(_left, r.grams);
      insert into public.lot_movements
        (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, created_by)
      values
        (r.lot_id, _group, 'investor', _r.investor_id, 'reserved',  -_take, 'reservation', _request_id::text, _me),
        (r.lot_id, _group, 'investor', _r.investor_id, 'available',  _take, 'reservation', _request_id::text, _me);
      _left := _left - _take;
    end loop;
    if _left > 0 then
      raise exception 'Could not release the un-bought quantity from the reservation';
    end if;
  end if;

  insert into public.buyback_matches
    (request_id, investor_id, hub_id, commodity_id, grams, price_per_kg,
     gross_ugx, fee_ugx, net_ugx, funded, due_at, accepted_by)
  values
    (_request_id, _r.investor_id, _r.hub_id, _r.commodity_id, _grams, _price_per_kg,
     _gross, _fee, _gross - _fee, _funded, _due, _me)
  returning id into _match;

  update public.buyback_requests set status = 'quoted' where id = _request_id;

  return _match;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. The investor answers
-- ---------------------------------------------------------------------
create or replace function public.accept_buyback(_match_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me    uuid := auth.uid();
  _m     public.buyback_matches;
  _entry uuid;
begin
  select * into _m from public.buyback_matches where id = _match_id for update;
  if not found or _m.investor_id <> _me then
    raise exception 'Buy-back not found';
  end if;
  -- Already done: return the entry that did it, so a retry after a dropped
  -- connection does not look like a failure and does not pay twice.
  if _m.status = 'settled' then
    return _m.journal_entry_id;
  end if;
  if _m.status <> 'reserved' then
    raise exception 'That buy-back is %', _m.status;
  end if;
  if not _m.funded and _m.due_at <= now() then
    raise exception 'That offer has passed its deadline';
  end if;

  -- Accepting a funded offer is the settlement: the money is there, so making
  -- the investor wait for an admin to press a second button would be theatre.
  if _m.funded then
    _entry := public._settle_buyback(_m.id);
    return _entry;
  end if;

  -- Conditional: the investor has accepted the terms, which is what starts the
  -- clock. Nothing else happens until Luba settles or the deadline passes.
  update public.buyback_requests set status = 'matched' where id = _m.request_id;
  return null;
end;
$$;

create or replace function public.decline_buyback(_match_id uuid, _reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me   uuid := auth.uid();
  _m    public.buyback_matches;
  _left bigint;
  _take bigint;
  _group uuid := gen_random_uuid();
  r     record;
begin
  select * into _m from public.buyback_matches where id = _match_id for update;
  if not found or _m.investor_id <> _me then
    raise exception 'Buy-back not found';
  end if;
  if _m.status <> 'reserved' then
    raise exception 'That buy-back is %', _m.status;
  end if;

  -- Give the produce back, unreserved.
  _left := _m.grams;
  for r in
    select lb.lot_id, lb.grams
    from public.lot_balances lb
    join public.stock_lots l on l.id = lb.lot_id
    where lb.owner_kind = 'investor' and lb.owner_id = _m.investor_id
      and lb.hub_id = _m.hub_id and lb.commodity_id = _m.commodity_id and lb.state = 'reserved'
    order by l.received_at desc, l.lot_number desc
  loop
    exit when _left = 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (r.lot_id, _group, 'investor', _m.investor_id, 'reserved',  -_take, 'reservation', _match_id::text, _reason, _me),
      (r.lot_id, _group, 'investor', _m.investor_id, 'available',  _take, 'reservation', _match_id::text, _reason, _me);
    _left := _left - _take;
  end loop;

  update public.buyback_matches set status = 'declined' where id = _m.id;
  update public.buyback_requests set status = 'withdrawn' where id = _m.request_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Settlement
-- ---------------------------------------------------------------------
-- The only place ownership and money both move. Internal: called by the funded
-- accept path and by an admin settling a conditional one, so the arithmetic and
-- the cost-basis release exist once.
create or replace function public._settle_buyback(_match_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _m      public.buyback_matches;
  _wallet uuid;
  _entry  uuid;
  _left   bigint;
  _take   bigint;
  _row    record;
begin
  select * into _m from public.buyback_matches where id = _match_id for update;
  if not found then
    raise exception 'Buy-back not found';
  end if;
  if _m.status = 'settled' then
    return _m.journal_entry_id;   -- retry
  end if;
  if _m.status <> 'reserved' then
    raise exception 'That buy-back is %', _m.status;
  end if;
  if not _m.funded and _m.due_at <= now() then
    raise exception 'That arrangement has passed its deadline — expire it instead';
  end if;

  -- Cash must actually be there on the day. Availability is re-checked rather
  -- than trusted from quote time, because other settlements may have happened.
  if _m.net_ugx > public._buyback_available_ugx() then
    raise exception 'Luba cannot fund % right now (% available). Do not settle; extend or let it expire.',
      _m.net_ugx, public._buyback_available_ugx();
  end if;

  _wallet := public._wallet_account(_m.investor_id);
  perform 1 from public.money_accounts where id = _wallet for update;
  perform public._lock_stock(_m.hub_id, _m.commodity_id);

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values ('trade_sell', 'BB-' || upper(substr(_m.id::text, 1, 8)),
          'buyback:' || _m.id,
          'Buy-back of ' || trim_scale(_m.grams / 1000.0) || ' kg bought from an investor',
          auth.uid())
  returning id into _entry;

  -- Luba pays net; the fee, if any, is Luba's income; the produce arrives on the
  -- platform's books at what was actually paid for it, fee included, so the
  -- cost basis of Luba's own stock is the real cost.
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, public._system_account('platform_trading'), _m.gross_ugx, 0),
    (_entry, _wallet, 0, _m.net_ugx);
  if _m.fee_ugx > 0 then
    insert into public.journal_lines (entry_id, account_id, debit, credit)
    values (_entry, public._system_account('fee_revenue'), 0, _m.fee_ugx);
  end if;

  -- Ownership: the reserved grams become Luba's, and only the grams on this
  -- arrangement — the investor may be holding other stock at the same hub.
  _left := _m.grams;
  for _row in
    select lb.lot_id, lb.grams
    from public.lot_balances lb
    join public.stock_lots l on l.id = lb.lot_id
    where lb.owner_kind = 'investor' and lb.owner_id = _m.investor_id
      and lb.hub_id = _m.hub_id and lb.commodity_id = _m.commodity_id and lb.state = 'reserved'
    order by l.received_at, l.lot_number
  loop
    exit when _left = 0;
    _take := least(_left, _row.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, journal_entry_id, reference, created_by)
    values
      (_row.lot_id, _m.id, 'investor', _m.investor_id, 'reserved', -_take, 'trade_sell', _entry, _m.id::text, auth.uid()),
      (_row.lot_id, _m.id, 'luba',     null,            'available', _take, 'trade_sell', _entry, _m.id::text, auth.uid());
    _left := _left - _take;
  end loop;
  if _left > 0 then
    raise exception 'Only % g of the % g were reserved — do not settle this', _m.grams - _left, _m.grams;
  end if;

  -- Release the investor's cost of the grams that left, oldest purchase first.
  -- Identical to a sale to Luba, because that is what this is.
  _left := _m.grams;
  for _row in
    select lm.lot_id, sum(lm.grams)::bigint as grams
    from public.lot_movements lm
    where lm.reference = _m.id::text and lm.movement_group = _m.id
      and lm.owner_kind = 'investor' and lm.owner_id = _m.investor_id and lm.grams < 0
    group by lm.lot_id
    having sum(lm.grams) < 0
    order by lm.lot_id
  loop
    _take := least(_left, -_row.grams);
    exit when _take <= 0;
    perform public._release_lot_cost(_row.lot_id, _m.investor_id, _take,
                                     'trade_sell', _entry, _m.id::text);
    _left := _left - _take;
  end loop;
  if _left <> 0 then
    raise exception 'Cost basis released % g short of a % g buy-back', _left, _m.grams;
  end if;

  update public.buyback_matches
     set status = 'settled', settled_at = now(), journal_entry_id = _entry
   where id = _m.id;
  update public.buyback_requests set status = 'completed' where id = _m.request_id;

  return _entry;
end;
$$;

revoke execute on function public._settle_buyback(uuid) from public, anon, authenticated;

-- An admin settles a conditional arrangement once the money is there.
create or replace function public.settle_buyback(_match_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _m public.buyback_matches;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can settle a buy-back' using errcode = 'insufficient_privilege';
  end if;
  select * into _m from public.buyback_matches where id = _match_id;
  if not found then
    raise exception 'Buy-back not found';
  end if;
  if _m.accepted_by = auth.uid() and _m.investor_id <> auth.uid() then
    -- The admin who quoted it may also settle it: unlike paying an investor out,
    -- this pays *into* the platform's own stock from its own cash, and the
    -- investor had to accept the price. Recorded in the audit row regardless.
    null;
  end if;
  return public._settle_buyback(_match_id);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Expiry, so a conditional arrangement cannot sit forever
-- ---------------------------------------------------------------------
create or replace function public.expire_buyback_matches()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _n    integer := 0;
  _m    public.buyback_matches;
  _left bigint;
  _take bigint;
  _group uuid;
  r     record;
begin
  for _m in
    select * from public.buyback_matches
    where status = 'reserved' and funded = false and due_at <= now()
    order by due_at
    for update skip locked
  loop
    _group := gen_random_uuid();
    _left := _m.grams;
    for r in
      select lb.lot_id, lb.grams
      from public.lot_balances lb
      join public.stock_lots l on l.id = lb.lot_id
      where lb.owner_kind = 'investor' and lb.owner_id = _m.investor_id
        and lb.hub_id = _m.hub_id and lb.commodity_id = _m.commodity_id and lb.state = 'reserved'
      order by l.received_at desc, l.lot_number desc
    loop
      exit when _left = 0;
      _take := least(_left, r.grams);
      insert into public.lot_movements
        (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
      values
        (r.lot_id, _group, 'investor', _m.investor_id, 'reserved',  -_take, 'reservation',
         _m.id::text, 'Buy-back deadline passed; produce returned', null),
        (r.lot_id, _group, 'investor', _m.investor_id, 'available',  _take, 'reservation',
         _m.id::text, 'Buy-back deadline passed; produce returned', null);
      _left := _left - _take;
    end loop;
    if _left > 0 then
      raise exception 'Could not release the reservation on buy-back %', _m.id;
    end if;

    update public.buyback_matches
       set status = 'expired', expired_at = now()
     where id = _m.id;
    update public.buyback_requests set status = 'expired' where id = _m.request_id;
    _n := _n + 1;
  end loop;

  return _n;
end;
$$;

revoke execute on function public.expire_buyback_matches() from public, anon, authenticated;

-- Let an admin run it by hand (a conditional arrangement reaching its deadline
-- should not depend on a cron job that might be paused).
create or replace function public.run_buyback_expiry()
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can run the expiry' using errcode = 'insufficient_privilege';
  end if;
  return public.expire_buyback_matches();
end;
$$;

revoke execute on function public.run_buyback_expiry() from public, anon;
grant  execute on function public.run_buyback_expiry() to authenticated;

-- ---------------------------------------------------------------------
-- 9. Reads
-- ---------------------------------------------------------------------
-- What the investor sees: their requests, and any arrangement that came back.
create or replace function public.get_my_buybacks()
returns table (
  request_id    uuid,
  commodity     text,
  hub           text,
  requested_grams bigint,
  asking_price_per_kg bigint,
  request_status public.buyback_request_status,
  requested_at  timestamptz,
  match_id      uuid,
  match_grams   bigint,
  price_per_kg  bigint,
  gross_ugx     bigint,
  fee_ugx       bigint,
  net_ugx       bigint,
  funded        boolean,
  due_at        timestamptz,
  match_status  public.buyback_match_status
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select r.id, c.name, h.name, r.grams, r.asking_price_per_kg, r.status, r.created_at,
         m.id, m.grams, m.price_per_kg, m.gross_ugx, m.fee_ugx, m.net_ugx,
         m.funded, m.due_at, m.status
  from public.buyback_requests r
  join public.commodities c on c.id = r.commodity_id
  join public.hubs h on h.id = r.hub_id
  left join public.buyback_matches m
    on m.request_id = r.id and m.status <> 'declined'
  where r.investor_id = _me
  order by r.created_at desc
  limit 100;
end;
$$;

revoke execute on function public.get_my_buybacks() from public, anon;
grant  execute on function public.get_my_buybacks() to authenticated;

-- What an admin sees: the queue, plus the cash position that decides what can
-- be funded. Both in one call, because quoting without knowing the cash is how
-- an unfunded promise gets made.
create or replace function public.list_buyback_queue()
returns table (
  request_id      uuid,
  investor_name   text,
  investor_phone  text,
  hub             text,
  commodity       text,
  grams           bigint,
  asking_price_per_kg bigint,
  wants           public.buyback_arrangement_pref,
  note            text,
  status          public.buyback_request_status,
  requested_at    timestamptz,
  match_id        uuid,
  match_grams     bigint,
  match_price_per_kg bigint,
  match_net_ugx   bigint,
  funded          boolean,
  due_at          timestamptz,
  match_status    public.buyback_match_status,
  available_ugx   bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _cash bigint;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.is_auditor()) then
    raise exception 'Not allowed to see buy-back requests' using errcode = 'insufficient_privilege';
  end if;

  _cash := public._buyback_available_ugx();

  return query
  select r.id, p.full_name, p.phone, h.name, c.name, r.grams, r.asking_price_per_kg,
         r.wants, r.note, r.status, r.created_at,
         m.id, m.grams, m.price_per_kg, m.net_ugx, m.funded, m.due_at, m.status,
         _cash
  from public.buyback_requests r
  join public.profiles p on p.id = r.investor_id
  join public.hubs h on h.id = r.hub_id
  join public.commodities c on c.id = r.commodity_id
  left join public.buyback_matches m
    on m.request_id = r.id and m.status <> 'declined'
  where r.status in ('open', 'quoted', 'matched')
  order by r.created_at
  limit 200;
end;
$$;

revoke execute on function public.list_buyback_queue() from public, anon;
grant  execute on function public.list_buyback_queue() to authenticated;

revoke execute on function
  public.request_buyback(uuid, uuid, uuid, bigint, bigint, public.buyback_arrangement_pref, text),
  public.quote_buyback(uuid, bigint, bigint, boolean, integer),
  public.accept_buyback(uuid),
  public.decline_buyback(uuid, text),
  public.settle_buyback(uuid)
from public, anon;
grant execute on function
  public.request_buyback(uuid, uuid, uuid, bigint, bigint, public.buyback_arrangement_pref, text),
  public.quote_buyback(uuid, bigint, bigint, boolean, integer),
  public.accept_buyback(uuid),
  public.decline_buyback(uuid, text),
  public.settle_buyback(uuid)
to authenticated;
