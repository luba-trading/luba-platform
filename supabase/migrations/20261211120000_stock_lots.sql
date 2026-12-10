-- =====================================================================
-- Luba Commodity Trading Platform — 0008 Stock lots and ownership
--
-- Replaces the two stock ledgers (hub stock + investor holdings) with
-- one lot ledger, so every kilogram has a batch, an owner and a state
-- (business decisions 1.1, 3, 4.1, 4.5, 13).
--
--  * stock_lots: one row per delivery (batch). Immutable. Records hub,
--    commodity, farmer, arrangement (outright purchase or consignment),
--    grade, and delivered / accepted / quarantined / rejected grams.
--  * lot_movements: append-only. Grams per lot per owner per state.
--      owner_kind: luba | farmer (consignment) | investor
--      state:      available | reserved | quarantined | in_transit
--    An ownership or state change is a pair of rows (out of one
--    bucket, into another) sharing movement_group. Physical stock at a
--    hub is the sum of every bucket of its lots.
--  * Investors buy Luba-owned available stock, allocated oldest lot
--    first; a sale back to Luba returns their oldest lots first.
--  * Consignment stock is recorded but NOT sellable to investors yet:
--    farmer settlement and commission are open (decisions 12.2, 12.3).
--  * Quarantined stock is never sellable; only an admin can release or
--    reject it, never the hub manager who received it (decision 3).
--  * Farmer payment is still not posted at intake (settlement open).
--
-- Existing rows in stock_movements / holding_movements are carried into
-- one opening lot per hub and commodity, then those tables are renamed
-- legacy_* and kept read-only for history.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Retire the old stock ledgers
-- ---------------------------------------------------------------------
drop function if exists public.record_farmer_delivery(uuid, uuid, bigint, uuid, text, text);
drop view public.holding_balances;
drop view public.hub_physical_stock;

alter table public.stock_movements   rename to legacy_stock_movements;
alter table public.holding_movements rename to legacy_holding_movements;

-- ---------------------------------------------------------------------
-- 2. Types
-- ---------------------------------------------------------------------
create type public.supply_arrangement as enum ('outright', 'consignment');
create type public.stock_owner_kind   as enum ('luba', 'farmer', 'investor');
create type public.stock_state        as enum ('available', 'reserved', 'quarantined', 'in_transit');
create type public.lot_movement_type  as enum (
  'intake',              -- delivery accepted or quarantined at intake
  'opening_balance',     -- carried over from the legacy ledgers
  'quarantine_release',  -- quarantined -> available after an admin decision
  'quarantine_reject',   -- quarantined stock rejected and leaves the hub
  'trade_buy',           -- luba -> investor
  'trade_sell',          -- investor -> luba (buy-back)
  'reservation',         -- available <-> reserved (collections, listings)
  'collection',          -- leaves the hub to the investor
  'transfer_out', 'transfer_in',
  'storage_loss', 'count_adjustment', 'reversal'
);

-- ---------------------------------------------------------------------
-- 3. Lots (batches)
-- ---------------------------------------------------------------------
create table public.stock_lots (
  id                        uuid primary key default gen_random_uuid(),
  lot_number                bigint generated always as identity unique,
  lot_code                  text not null unique,
  hub_id                    uuid not null references public.hubs (id) on delete restrict,
  commodity_id              uuid not null references public.commodities (id) on delete restrict,
  arrangement               public.supply_arrangement not null,
  farmer_id                 uuid references public.profiles (id) on delete restrict,
  quality_grade             text,
  delivered_grams           bigint not null check (delivered_grams > 0),
  accepted_grams            bigint not null check (accepted_grams >= 0),
  quarantined_grams         bigint not null check (quarantined_grams >= 0),
  rejected_grams            bigint not null check (rejected_grams >= 0),
  rejection_reason          text,
  farmer_price_per_kg_ugx   bigint check (farmer_price_per_kg_ugx > 0),  -- agreed price, outright only
  parent_lot_id             uuid references public.stock_lots (id),     -- for later splits / transfers
  reference                 text,
  received_by               uuid references public.profiles (id),
  received_at               timestamptz not null default now(),
  constraint grams_add_up check (delivered_grams = accepted_grams + quarantined_grams + rejected_grams),
  constraint rejection_explained check (rejected_grams = 0 or rejection_reason is not null),
  constraint consignment_has_farmer check (arrangement <> 'consignment' or farmer_id is not null),
  constraint farmer_price_outright_only check (arrangement = 'outright' or farmer_price_per_kg_ugx is null)
);
create index stock_lots_hub_commodity_idx on public.stock_lots (hub_id, commodity_id, received_at, lot_number);
create index stock_lots_farmer_idx on public.stock_lots (farmer_id) where farmer_id is not null;

-- ---------------------------------------------------------------------
-- 4. Lot movements (the one stock ledger)
-- ---------------------------------------------------------------------
create table public.lot_movements (
  id                bigint generated always as identity primary key,
  lot_id            uuid not null references public.stock_lots (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id),          -- copied from the lot on insert
  commodity_id      uuid not null references public.commodities (id),   -- so investors never need to read lots
  movement_group    uuid not null,     -- rows of one change share this
  owner_kind        public.stock_owner_kind not null,
  owner_id          uuid references public.profiles (id) on delete restrict,
  state             public.stock_state not null,
  grams             bigint not null check (grams <> 0),
  movement_type     public.lot_movement_type not null,
  journal_entry_id  uuid references public.journal_entries (id),
  reference         text,
  note              text,
  created_by        uuid references public.profiles (id),
  created_at        timestamptz not null default now(),
  constraint owner_matches_kind check ((owner_kind = 'luba') = (owner_id is null))
);
create index lot_movements_lot_idx   on public.lot_movements (lot_id, owner_kind, owner_id, state);
create index lot_movements_hub_idx   on public.lot_movements (hub_id, commodity_id, owner_kind, state);
create index lot_movements_owner_idx on public.lot_movements (owner_id, lot_id) where owner_id is not null;
create index lot_movements_group_idx on public.lot_movements (movement_group);

-- hub_id / commodity_id always come from the lot, whatever the caller passed.
create or replace function public.lot_movement_fill_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select l.hub_id, l.commodity_id into new.hub_id, new.commodity_id
  from public.stock_lots l where l.id = new.lot_id;
  return new;
end;
$$;

create trigger lot_movements_fill_location before insert on public.lot_movements
  for each row execute function public.lot_movement_fill_location();

-- No bucket of a lot may ever go negative. Deferred so a pair can be
-- inserted in any order; runs as definer so RLS cannot hide rows.
create or replace function public.check_lot_bucket_not_negative()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare _g bigint;
begin
  select coalesce(sum(grams), 0) into _g
  from public.lot_movements
  where lot_id = new.lot_id and owner_kind = new.owner_kind
    and owner_id is not distinct from new.owner_id and state = new.state;
  if _g < 0 then
    raise exception 'Lot % would hold % g for % % in state %',
      new.lot_id, _g, new.owner_kind, coalesce(new.owner_id::text, ''), new.state;
  end if;
  return null;
end;
$$;

create constraint trigger lot_movements_not_negative
  after insert on public.lot_movements
  deferrable initially deferred
  for each row execute function public.check_lot_bucket_not_negative();

-- Append-only, like every other ledger.
do $$
declare t text;
begin
  foreach t in array array['stock_lots', 'lot_movements'] loop
    execute format(
      'create trigger %1$s_no_update_delete before update or delete on public.%1$I
         for each row execute function public.forbid_mutation()', t);
    execute format(
      'create trigger %1$s_no_truncate before truncate on public.%1$I
         for each statement execute function public.forbid_mutation()', t);
  end loop;
end $$;

create trigger audit_stock_lots after insert on public.stock_lots
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 5. Views (same names and columns as before where the app uses them)
-- ---------------------------------------------------------------------
create view public.lot_balances
with (security_invoker = true) as
select lot_id, hub_id, commodity_id, owner_kind, owner_id, state, sum(grams)::bigint as grams
from public.lot_movements
group by lot_id, hub_id, commodity_id, owner_kind, owner_id, state
having sum(grams) <> 0;

-- An investor's holdings in every state (reserved stock is still theirs).
create view public.holding_balances
with (security_invoker = true) as
select owner_id as investor_id, commodity_id, hub_id, sum(grams)::bigint as grams
from public.lot_balances
where owner_kind = 'investor'
group by owner_id, commodity_id, hub_id;

create view public.hub_physical_stock
with (security_invoker = true) as
select hub_id, commodity_id, sum(grams)::bigint as grams
from public.lot_balances
group by hub_id, commodity_id;

-- ---------------------------------------------------------------------
-- 6. Row level security
-- ---------------------------------------------------------------------
alter table public.stock_lots    enable row level security;
alter table public.lot_movements enable row level security;

-- Lots: admins/auditors, and managers of the lot's hub. Investors will
-- see the batches behind their holdings through a dedicated function
-- (portfolio step), without farmer details.
create policy stock_lots_select on public.stock_lots for select to authenticated
  using (public.can_read_all() or public.is_hub_manager_of(hub_id));

-- Movements: investors see their own; hub managers see their hub's
-- non-investor buckets (hub totals come from hub_stock_summary).
create policy lot_movements_select on public.lot_movements for select to authenticated
  using (
    public.can_read_all()
    or (owner_kind = 'investor' and owner_id = auth.uid())
    or (owner_kind <> 'investor' and public.is_hub_manager_of(hub_id))
  );

revoke insert, update, delete, truncate on public.stock_lots, public.lot_movements from anon, authenticated;
revoke all on public.stock_lots, public.lot_movements from anon;

-- The legacy tables stay readable to admins/auditors only.
drop policy if exists stock_movements_select on public.legacy_stock_movements;
drop policy if exists holding_movements_select on public.legacy_holding_movements;
create policy legacy_stock_movements_select on public.legacy_stock_movements for select to authenticated
  using (public.can_read_all());
create policy legacy_holding_movements_select on public.legacy_holding_movements for select to authenticated
  using (public.can_read_all());

-- ---------------------------------------------------------------------
-- 7. Opening balances from the legacy ledgers
-- ---------------------------------------------------------------------
do $$
declare
  r        record;
  _lot     uuid;
  _group   uuid;
  _held    bigint;
begin
  for r in
    select s.hub_id, s.commodity_id, h.code as hub_code, c.code as commodity_code, sum(s.grams)::bigint as grams
    from public.legacy_stock_movements s
    join public.hubs h on h.id = s.hub_id
    join public.commodities c on c.id = s.commodity_id
    group by s.hub_id, s.commodity_id, h.code, c.code
    having sum(s.grams) > 0
  loop
    select coalesce(sum(grams), 0) into _held from public.legacy_holding_movements
     where hub_id = r.hub_id and commodity_id = r.commodity_id;
    if _held > r.grams then
      raise exception 'Legacy data: investors hold % g of % at % but only % g is in stock',
        _held, r.commodity_code, r.hub_code, r.grams;
    end if;

    insert into public.stock_lots (lot_code, hub_id, commodity_id, arrangement, delivered_grams,
                                   accepted_grams, quarantined_grams, rejected_grams, reference)
    values (r.hub_code || '-' || r.commodity_code || '-OPENING', r.hub_id, r.commodity_id, 'outright',
            r.grams, r.grams, 0, 0, 'Opening balance from legacy stock ledger')
    returning id into _lot;

    _group := gen_random_uuid();
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note)
    values (_lot, _group, 'luba', null, 'available', r.grams, 'opening_balance', 'Legacy hub stock');

    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note)
    select _lot, _group, 'luba', null, 'available', -sum(grams), 'opening_balance', 'Legacy investor holdings'
    from public.legacy_holding_movements
    where hub_id = r.hub_id and commodity_id = r.commodity_id
    having sum(grams) > 0;

    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note)
    select _lot, _group, 'investor', investor_id, 'available', sum(grams), 'opening_balance', 'Legacy investor holding'
    from public.legacy_holding_movements
    where hub_id = r.hub_id and commodity_id = r.commodity_id
    group by investor_id
    having sum(grams) > 0;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 8. Helpers (same names/signatures the trade functions already call)
-- ---------------------------------------------------------------------
-- Luba-owned, available grams at a hub: what investors can buy.
create or replace function public._available_grams(_hub uuid, _commodity uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(grams), 0)::bigint
  from public.lot_movements
  where hub_id = _hub and commodity_id = _commodity
    and owner_kind = 'luba' and state = 'available';
$$;

-- An investor's available (not reserved) grams at a hub: what they can sell.
create or replace function public._holding_grams(_investor uuid, _hub uuid, _commodity uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(grams), 0)::bigint
  from public.lot_movements
  where hub_id = _hub and commodity_id = _commodity
    and owner_kind = 'investor' and owner_id = _investor and state = 'available';
$$;

-- Move grams from one owner to another within the same state, taking
-- the oldest lots first. Returns grams that could not be moved (0 = ok).
create or replace function public._transfer_ownership(
  _hub uuid, _commodity uuid, _grams bigint,
  _from_kind public.stock_owner_kind, _from_id uuid,
  _to_kind public.stock_owner_kind, _to_id uuid,
  _movement_type public.lot_movement_type, _journal_entry uuid, _reference text
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  _left  bigint := _grams;
  _take  bigint;
  _group uuid := gen_random_uuid();
  r      record;
begin
  for r in
    select m.lot_id, sum(m.grams)::bigint as grams
    from public.lot_movements m
    join public.stock_lots l on l.id = m.lot_id
    where m.hub_id = _hub and m.commodity_id = _commodity
      and m.owner_kind = _from_kind and m.owner_id is not distinct from _from_id
      and m.state = 'available'
    group by m.lot_id, l.received_at, l.lot_number
    having sum(m.grams) > 0
    order by l.received_at, l.lot_number
  loop
    exit when _left = 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, journal_entry_id, reference, created_by)
    values
      (r.lot_id, _group, _from_kind, _from_id, 'available', -_take, _movement_type, _journal_entry, _reference, auth.uid()),
      (r.lot_id, _group, _to_kind,   _to_id,   'available',  _take, _movement_type, _journal_entry, _reference, auth.uid());
    _left := _left - _take;
  end loop;
  return _left;
end;
$$;

revoke execute on function
  public._available_grams(uuid, uuid), public._holding_grams(uuid, uuid, uuid),
  public._transfer_ownership(uuid, uuid, bigint, public.stock_owner_kind, uuid,
                             public.stock_owner_kind, uuid, public.lot_movement_type, uuid, text),
  public.check_lot_bucket_not_negative(), public.lot_movement_fill_location()
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 9. Receiving a delivery (hub manager of that hub, or admin)
-- ---------------------------------------------------------------------
create or replace function public.receive_delivery(
  _hub_id               uuid,
  _commodity_id         uuid,
  _arrangement          public.supply_arrangement,
  _accepted_grams       bigint,
  _quarantined_grams    bigint default 0,
  _rejected_grams       bigint default 0,
  _farmer_id            uuid default null,
  _quality_grade        text default null,
  _rejection_reason     text default null,
  _farmer_price_per_kg  bigint default null,
  _reference            text default null
) returns public.stock_lots
language plpgsql security definer set search_path = ''
as $$
declare
  _lot    public.stock_lots;
  _owner  public.stock_owner_kind;
  _group  uuid := gen_random_uuid();
  _hub    text;
  _com    text;
  _seq    int;
  _accepted    bigint := coalesce(_accepted_grams, 0);
  _quarantined bigint := coalesce(_quarantined_grams, 0);
  _rejected    bigint := coalesce(_rejected_grams, 0);
begin
  if not (public.is_hub_manager_of(_hub_id) or public.is_admin()) then
    raise exception 'Not allowed to receive deliveries at this hub' using errcode = 'insufficient_privilege';
  end if;
  select code into _hub from public.hubs where id = _hub_id and is_active;
  if not found then raise exception 'Hub not found or inactive'; end if;
  select code into _com from public.commodities where id = _commodity_id;
  if not found then raise exception 'Unknown commodity'; end if;

  if _accepted < 0 or _quarantined < 0 or _rejected < 0 or _accepted + _quarantined + _rejected = 0 then
    raise exception 'Enter the accepted, quarantined and rejected quantities';
  end if;
  if _rejected > 0 and coalesce(trim(_rejection_reason), '') = '' then
    raise exception 'Give a reason for the rejected quantity';
  end if;
  if _arrangement = 'consignment' and _farmer_id is null then
    raise exception 'A consignment must name the farmer who owns it';
  end if;
  if _farmer_id is not null and not exists (
       select 1 from public.user_roles where user_id = _farmer_id and role = 'farmer') then
    raise exception 'The selected person is not registered as a farmer';
  end if;
  if _arrangement = 'consignment' and _farmer_price_per_kg is not null then
    raise exception 'Consignment stock has no purchase price; the farmer is paid from the sale';
  end if;
  if _farmer_price_per_kg is not null and _farmer_price_per_kg <= 0 then
    raise exception 'The farmer price must be positive';
  end if;

  perform public._lock_stock(_hub_id, _commodity_id);

  -- HUB-COMMODITY-YYMMDD-NN, numbered per hub, commodity and Kampala day
  select count(*) + 1 into _seq from public.stock_lots
   where hub_id = _hub_id and commodity_id = _commodity_id
     and lot_code !~ '-OPENING$'
     and (received_at at time zone 'Africa/Kampala')::date = (now() at time zone 'Africa/Kampala')::date;

  insert into public.stock_lots (
    lot_code, hub_id, commodity_id, arrangement, farmer_id, quality_grade,
    delivered_grams, accepted_grams, quarantined_grams, rejected_grams, rejection_reason,
    farmer_price_per_kg_ugx, reference, received_by)
  values (
    _hub || '-' || _com || '-' || to_char(now() at time zone 'Africa/Kampala', 'YYMMDD') || '-' || lpad(_seq::text, 2, '0'),
    _hub_id, _commodity_id, _arrangement, _farmer_id, nullif(trim(_quality_grade), ''),
    _accepted + _quarantined + _rejected, _accepted, _quarantined, _rejected, nullif(trim(_rejection_reason), ''),
    _farmer_price_per_kg, nullif(trim(_reference), ''), auth.uid())
  returning * into _lot;

  _owner := case when _arrangement = 'consignment' then 'farmer' else 'luba' end;

  if _accepted > 0 then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, created_by)
    values (_lot.id, _group, _owner, case when _owner = 'farmer' then _farmer_id end, 'available', _accepted, 'intake', auth.uid());
  end if;
  if _quarantined > 0 then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, created_by)
    values (_lot.id, _group, _owner, case when _owner = 'farmer' then _farmer_id end, 'quarantined', _quarantined, 'intake', auth.uid());
  end if;

  return _lot;
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Quarantine decision (admin only; never the person who received it)
-- ---------------------------------------------------------------------
create or replace function public.resolve_quarantine(
  _lot_id uuid, _grams bigint, _release boolean, _note text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _lot    public.stock_lots;
  _owner  public.stock_owner_kind;
  _owner_id uuid;
  _held   bigint;
  _group  uuid := gen_random_uuid();
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide on quarantined stock' using errcode = 'insufficient_privilege';
  end if;
  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if _lot.received_by = auth.uid() then
    raise exception 'Someone other than the person who received this lot must decide' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_note), '') = '' then
    raise exception 'Record the reason for the decision';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;

  perform public._lock_stock(_lot.hub_id, _lot.commodity_id);

  _owner := case when _lot.arrangement = 'consignment' then 'farmer' else 'luba' end;
  _owner_id := case when _owner = 'farmer' then _lot.farmer_id end;

  select coalesce(sum(grams), 0) into _held from public.lot_movements
   where lot_id = _lot_id and owner_kind = _owner and owner_id is not distinct from _owner_id and state = 'quarantined';
  if _held < _grams then
    raise exception 'Only % kg of this lot is quarantined', trim_scale(_held / 1000.0);
  end if;

  insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note, created_by)
  values (_lot_id, _group, _owner, _owner_id, 'quarantined', -_grams,
          case when _release then 'quarantine_release' else 'quarantine_reject' end::public.lot_movement_type,
          trim(_note), auth.uid());

  if _release then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note, created_by)
    values (_lot_id, _group, _owner, _owner_id, 'available', _grams, 'quarantine_release', trim(_note), auth.uid());
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 11. Trades now move ownership of specific lots (same signature)
-- ---------------------------------------------------------------------
create or replace function public.execute_trade_quote(_quote_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _q      public.trade_quotes;
  _wallet uuid;
  _entry  uuid;
  _left   bigint;
begin
  perform public._assert_can_trade(auth.uid());

  select * into _q from public.trade_quotes where id = _quote_id for update;
  if not found or _q.investor_id <> auth.uid() then
    raise exception 'Quote not found';
  end if;
  if _q.status = 'executed' then
    return _q.journal_entry_id;   -- double-click / retry: already done
  end if;
  if _q.status <> 'open' then
    raise exception 'This quote is %', _q.status;
  end if;
  if _q.expires_at < now() then
    raise exception 'Quote expired — please get a new price';
  end if;

  _wallet := public._wallet_account(_q.investor_id);

  -- lock order everywhere: wallet row, then stock advisory lock
  perform 1 from public.money_accounts where id = _wallet for update;
  perform public._lock_stock(_q.hub_id, _q.commodity_id);

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values (
    case when _q.side = 'buy' then 'trade_buy' else 'trade_sell' end::public.journal_entry_type,
    _q.id::text, 'quote:' || _q.id,
    initcap(_q.side::text) || ' ' || trim_scale(_q.grams / 1000.0) || ' kg', auth.uid())
  returning id into _entry;

  if _q.side = 'buy' then
    if public._account_balance(_wallet) < _q.net_ugx then
      raise exception 'Insufficient wallet balance';
    end if;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, _wallet, _q.net_ugx, 0),
      (_entry, public._system_account('platform_trading'), 0, _q.gross_ugx);
    if _q.fee_ugx > 0 then
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      values (_entry, public._system_account('fee_revenue'), 0, _q.fee_ugx);
    end if;

    _left := public._transfer_ownership(_q.hub_id, _q.commodity_id, _q.grams,
               'luba', null, 'investor', _q.investor_id, 'trade_buy', _entry, _q.id::text);
    if _left > 0 then
      raise exception 'Not enough stock available at this hub';
    end if;
  else
    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('platform_trading'), _q.gross_ugx, 0),
      (_entry, _wallet, 0, _q.net_ugx);
    if _q.fee_ugx > 0 then
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      values (_entry, public._system_account('fee_revenue'), 0, _q.fee_ugx);
    end if;

    _left := public._transfer_ownership(_q.hub_id, _q.commodity_id, _q.grams,
               'investor', _q.investor_id, 'luba', null, 'trade_sell', _entry, _q.id::text);
    if _left > 0 then
      raise exception 'You no longer hold that much at this hub';
    end if;
  end if;

  update public.trade_quotes
     set status = 'executed', executed_at = now(), journal_entry_id = _entry
   where id = _q.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 12. Read helpers
-- ---------------------------------------------------------------------
-- What investors can buy: Luba-owned available stock. Same signature.
create or replace function public.get_available_stock()
returns table (hub_id uuid, commodity_id uuid, available_grams bigint)
language sql stable security definer set search_path = ''
as $$
  select hub_id, commodity_id, coalesce(sum(grams), 0)::bigint
  from public.lot_movements
  where owner_kind = 'luba' and state = 'available'
  group by hub_id, commodity_id;
$$;

-- Hub totals by owner kind and state, without investor detail.
create or replace function public.hub_stock_summary(_hub_id uuid default null)
returns table (
  hub_id uuid, commodity_id uuid, owner_kind public.stock_owner_kind,
  state public.stock_state, grams bigint
)
language sql stable security definer set search_path = ''
as $$
  select m.hub_id, m.commodity_id, m.owner_kind, m.state, sum(m.grams)::bigint
  from public.lot_movements m
  where (_hub_id is null or m.hub_id = _hub_id)
    and (public.can_read_all() or public.is_hub_manager_of(m.hub_id))
  group by m.hub_id, m.commodity_id, m.owner_kind, m.state
  having sum(m.grams) <> 0;
$$;

-- ---------------------------------------------------------------------
-- 13. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.receive_delivery(uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text),
  public.resolve_quarantine(uuid, bigint, boolean, text),
  public.hub_stock_summary(uuid)
from public, anon;

grant execute on function
  public.receive_delivery(uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text),
  public.resolve_quarantine(uuid, bigint, boolean, text),
  public.hub_stock_summary(uuid)
to authenticated;
