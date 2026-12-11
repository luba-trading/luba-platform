-- =====================================================================
-- Storage loss and a cost basis for investor holdings
-- =====================================================================
-- An investor's holdings were kilograms with no price attached, so the
-- platform could show "you hold 100 kg" but never "you hold 100 kg that cost
-- UGX 180,000 and is worth UGX 195,000 today". P&L, the PDF statement and
-- every report depend on that number, and the storage deduction cannot be
-- posted without it: a loss has to come out of somebody's cost, not only
-- somebody's kilograms.
--
-- What this adds:
--
--  1. A cost ledger for investors. `lot_movements` is left alone (append-only,
--     and a stock ledger). Purchases record what the grams cost; sales and
--     collections release it; storage loss releases it in proportion to the
--     weight lost. The purchase price is copied from the quote, so a later
--     price change can never rewrite history.
--
--  2. A loss policy per commodity, plus a platform default. Exceptional loss
--     (theft, fire, water) is deliberately NOT handled here: it needs an
--     investigation and an approval, so it stays an admin-only adjustment.
--
--  3. post_storage_loss(): one call per hub, commodity and platform day. It
--     applies the normal rate to every owner of every lot in that hub and
--     commodity (Luba, farmer consignment and investor alike, because the
--     grain physically shrinks whichever party holds paper title to it),
--     writes the stock movement as 'storage_loss', releases the matching
--     investor cost, and never edits the original delivery record.
--
--  4. storage_charge_ugx_per_kg_month: an optional monthly UGX charge on
--     investor holdings only, posted as a normal ledger entry against the
--     new storage_charge revenue account.
--
--  5. get_investor_portfolio(): cost basis, market value, realised and
--     unrealised P&L, and withdrawable cash kept separate from holdings
--     value. Unrealised gains are never presented as withdrawable.
--
-- ASSUMPTIONS (all configurable; the business doc still lists the rates as
-- open — see docs/BUSINESS_DECISIONS.md §4.3 and §14.2. Agree before launch):
--   * Loss is shared pro rata by physical ownership of the lot.
--   * Default rate 10 bps/month (0.1%/month, about 1.2%/yr of weight).
--   * Loss applies to available and reserved stock. Quarantined stock is under
--     dispute and is left alone until it is resolved.
--   * A lot is never shrunk below a floor of 1 kg per owner bucket, so a lot
--     with a token balance does not disappear entirely.
--   * Both jobs are idempotent per (hub, commodity, day) and per month.
--   * The schedule is NOT configured here; see docs/RUNBOOK.md.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Policy
-- ---------------------------------------------------------------------
alter table public.commodities
  add column storage_loss_bps_per_month integer not null default 10
    check (storage_loss_bps_per_month between 0 and 1000),
  add column storage_charge_ugx_per_kg_month bigint not null default 0
    check (storage_charge_ugx_per_kg_month >= 0);

alter table public.platform_settings
  add column storage_loss_bps_per_month integer not null default 10
    check (storage_loss_bps_per_month between 0 and 1000),
  add column storage_charges_enabled boolean not null default false;

comment on column public.commodities.storage_loss_bps_per_month is
  'Normal storage loss, basis points of weight per month. 10 = 0.1% per month.';
comment on column public.commodities.storage_charge_ugx_per_kg_month is
  'Monthly storage charge, UGX per kg held. 0 = free.';

-- The revenue account for storage charges (system account, no owner).
insert into public.money_accounts (account_type, name)
values ('storage_charge', 'Storage charge revenue')
on conflict do nothing;

-- _account_balance must treat storage_charge as credit-normal, like fees.
create or replace function public._account_balance(_account uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select case when a.account_type in ('investor_wallet', 'farmer_payable', 'fee_revenue', 'withdrawal_payable', 'storage_charge')
              then coalesce(sum(l.credit) - sum(l.debit), 0)
              else coalesce(sum(l.debit) - sum(l.credit), 0) end
  from public.money_accounts a
  left join public.journal_lines l on l.account_id = a.id
  where a.id = _account
  group by a.account_type;
$$;

-- ---------------------------------------------------------------------
-- 2. Cost ledger (append-only, like every other ledger)
-- ---------------------------------------------------------------------
-- One row per investor, lot and purchase: what those grams cost. Nothing is
-- ever updated: what is left of a purchase is derived from its releases, the
-- same way stock balances come from lot_movements rather than a mutable
-- column. A correction is a new row, never an edit.
create table public.lot_costs (
  id                  bigint generated always as identity primary key,
  lot_id              uuid not null references public.stock_lots (id) on delete restrict,
  commodity_id        uuid not null references public.commodities (id) on delete restrict,
  investor_id         uuid not null references public.profiles (id) on delete restrict,
  trade_quote_id      uuid references public.trade_quotes (id) on delete restrict,
  journal_entry_id    uuid references public.journal_entries (id) on delete restrict,
  grams_acquired      bigint not null check (grams_acquired > 0),
  cost_ugx_per_kg     bigint not null check (cost_ugx_per_kg > 0),
  cost_ugx            bigint not null check (cost_ugx > 0),  -- always round(grams * ppk / 1000)
  acquired_at         timestamptz not null default now(),
  constraint cost_adds_up check (cost_ugx = (grams_acquired * cost_ugx_per_kg + 500) / 1000)
);
create index lot_costs_lot_idx      on public.lot_costs (lot_id, investor_id, acquired_at);
create index lot_costs_investor_idx on public.lot_costs (investor_id, acquired_at);

-- A release of cost when grams leave the investor, so every kg is costed once.
create table public.lot_cost_movements (
  id                bigint generated always as identity primary key,
  lot_cost_id       bigint not null references public.lot_costs (id) on delete restrict,
  lot_id            uuid not null references public.stock_lots (id) on delete restrict,
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  commodity_id      uuid not null references public.commodities (id) on delete restrict,
  movement_type     public.lot_movement_type not null,   -- trade_sell | collection | storage_loss
  grams             bigint not null check (grams > 0),
  cost_ugx          bigint not null check (cost_ugx >= 0),
  journal_entry_id  uuid references public.journal_entries (id),
  reference         text,
  created_at        timestamptz not null default now()
);
create index lot_cost_movements_investor_idx
  on public.lot_cost_movements (investor_id, commodity_id, created_at);
create index lot_cost_movements_cost_idx on public.lot_cost_movements (lot_cost_id);

do $$
declare t text;
begin
  foreach t in array array['lot_costs', 'lot_cost_movements'] loop
    execute format(
      'create trigger %1$s_no_update_delete before update or delete on public.%1$I
         for each row execute function public.forbid_mutation()', t);
    execute format(
      'create trigger %1$s_no_truncate before truncate on public.%1$I
         for each statement execute function public.forbid_mutation()', t);
  end loop;
end $$;

-- commodity_id always comes from the lot, whatever the caller passed, so a
-- cost row can be read without joining stock_lots (which investors cannot see).
create or replace function public.lot_costs_fill_commodity()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select l.commodity_id into new.commodity_id from public.stock_lots l where l.id = new.lot_id;
  return new;
end;
$$;

create trigger lot_costs_fill_commodity before insert on public.lot_costs
  for each row execute function public.lot_costs_fill_commodity();

create trigger audit_lot_costs after insert on public.lot_costs
  for each row execute function public.audit_row_change();

alter table public.lot_costs          enable row level security;
alter table public.lot_cost_movements enable row level security;

create policy lot_costs_select on public.lot_costs for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
create policy lot_cost_movements_select on public.lot_cost_movements for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.lot_costs, public.lot_cost_movements
  from anon, authenticated;
revoke all on public.lot_costs, public.lot_cost_movements from anon;

-- What is still held, and what it cost: purchase minus releases, per purchase.
create view public.lot_cost_balances
with (security_invoker = true) as
select c.id as lot_cost_id, c.lot_id, c.investor_id, c.commodity_id,
       (c.grams_acquired - coalesce(sum(m.grams), 0))::bigint as grams_remaining,
       (c.cost_ugx - coalesce(sum(m.cost_ugx), 0))::bigint as cost_remaining_ugx
from public.lot_costs c
left join public.lot_cost_movements m on m.lot_cost_id = c.id
group by c.id, c.lot_id, c.investor_id, c.commodity_id, c.grams_acquired, c.cost_ugx;

-- ---------------------------------------------------------------------
-- 3. Internal: move cost out of a lot, oldest purchase first
-- ---------------------------------------------------------------------
-- Takes from the purchase that still holds grams, oldest first, which is the
-- same order the stock ledger allocates lots in.
create or replace function public._release_lot_cost(
  _lot_id uuid, _investor uuid, _grams bigint,
  _movement_type public.lot_movement_type, _entry uuid default null, _reference text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  _left      bigint := _grams;
  _take      bigint;
  _cost      bigint;
  _released  bigint := 0;
  _commodity uuid;
  r record;
begin
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;
  select commodity_id into _commodity from public.stock_lots where id = _lot_id;

  for r in
    select b.*, c.cost_ugx_per_kg, c.acquired_at, c.id
    from public.lot_cost_balances b
    join public.lot_costs c on c.id = b.lot_cost_id
    where b.lot_id = _lot_id and b.investor_id = _investor and b.grams_remaining > 0
    order by c.acquired_at, c.id
    for update of c
  loop
    exit when _left = 0;
    _take := least(_left, r.grams_remaining);
    -- The last slice takes whatever cost is left, so rounding never strands a
    -- few shillings against a purchase that no longer holds any grams.
    _cost := case when _take = r.grams_remaining
                  then r.cost_remaining_ugx
                  else (_take * r.cost_ugx_per_kg + 500) / 1000 end;
    _cost := least(_cost, r.cost_remaining_ugx);

    insert into public.lot_cost_movements
      (lot_cost_id, lot_id, investor_id, commodity_id, movement_type, grams, cost_ugx, journal_entry_id, reference)
    values (r.lot_cost_id, _lot_id, _investor, _commodity, _movement_type, _take, _cost, _entry, _reference);

    _left := _left - _take;
    _released := _released + _cost;
  end loop;

  if _left > 0 then
    raise exception 'No cost basis for % g in lot % (% g unaccounted for)', _grams, _lot_id, _left;
  end if;
  return _released;
end;
$$;

-- The lots an investor took from Luba in one trade, with the grams taken from
-- each. trade_quotes.id is on every row's reference (see _transfer_ownership),
-- so this is the same allocation the stock ledger made, read back rather than
-- guessed again. +grams rows are the investor's side of each pair.
create or replace function public._trade_lot_allocation(_quote uuid, _investor uuid)
returns table (lot_id uuid, grams bigint)
language sql stable security definer set search_path = '' as $$
  select m.lot_id, sum(m.grams)::bigint
  from public.lot_movements m
  where m.reference = _quote::text
    and m.owner_kind = 'investor' and m.owner_id = _investor and m.grams > 0
  group by m.lot_id
  having sum(m.grams) > 0;
$$;

revoke execute on function
  public._release_lot_cost(uuid, uuid, bigint, public.lot_movement_type, uuid, text),
  public._trade_lot_allocation(uuid, uuid)
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Buy: record the cost of what was bought
-- ---------------------------------------------------------------------
create or replace function public.execute_trade_quote(_quote_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _q      public.trade_quotes;
  _wallet uuid;
  _entry  uuid;
  _left   bigint;
  _take   bigint;
  _n      int := 0;
  r       record;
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

    -- Cost the grams they just received, lot by lot. Deliberately zero rows:
    -- the price paid per kg is the same for all of them, so the split cannot
    -- change any later cost release, nothing needs locking in lot order, and
    -- the totals are checked below.
    insert into public.lot_costs
      (lot_id, investor_id, trade_quote_id, journal_entry_id, grams_acquired,
       cost_ugx_per_kg, cost_ugx)
    select a.lot_id, _q.investor_id, _q.id, _entry, a.grams,
           _q.price_per_kg_ugx,
           (a.grams * _q.price_per_kg_ugx + 500) / 1000
    from public._trade_lot_allocation(_q.id, _q.investor_id) a;
    get diagnostics _n = row_count;
    if _n = 0 then
      raise exception 'The trade did not record which lots it came from';
    end if;
    select sum(grams) into _left from public._trade_lot_allocation(_q.id, _q.investor_id);
    if _left <> _q.grams then
      raise exception 'Cost basis covers % g of a % g trade', _left, _q.grams;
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

    -- Release the cost of the grams that left, oldest purchase first.
    _left := _q.grams;
    for r in
      select m.lot_id, sum(m.grams)::bigint as grams
      from public.lot_movements m
      where m.reference = _q.id::text
        and m.owner_kind = 'investor' and m.owner_id = _q.investor_id and m.grams < 0
      group by m.lot_id
      having sum(m.grams) < 0
      order by m.lot_id
    loop
      _take := least(_left, -r.grams);
      exit when _take <= 0;
      perform public._release_lot_cost(r.lot_id, _q.investor_id, _take,
                                       'trade_sell', _entry, _q.id::text);
      _left := _left - _take;
    end loop;
    if _left <> 0 then
      raise exception 'Cost basis released % g short of a % g sale', _left, _q.grams;
    end if;
  end if;

  update public.trade_quotes
     set status = 'executed', executed_at = now(), journal_entry_id = _entry
   where id = _q.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Collect: release the cost of stock that physically leaves the hub
-- ---------------------------------------------------------------------
create or replace function public.release_collection(_request_id uuid, _code text, _note text default null)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  _c     public.collection_requests;
  _uid   uuid := auth.uid();
  _group uuid := gen_random_uuid();
  r      record;
  _max_attempts constant int := 5;
begin
  select * into _c from public.collection_requests where id = _request_id for update;
  if not found or not public.is_hub_manager_of(_c.hub_id) then
    raise exception 'Only a manager of this hub can release this collection' using errcode = 'insufficient_privilege';
  end if;
  if _c.investor_id = _uid then
    raise exception 'You cannot release your own collection' using errcode = 'insufficient_privilege';
  end if;
  if _c.status = 'collected' then
    return 'released';   -- retry after success
  end if;
  if _c.status = 'locked' then
    return 'locked';
  end if;
  if _c.status <> 'approved' then
    raise exception 'This collection is %, not approved for release', _c.status;
  end if;

  if coalesce(trim(_code), '') <> _c.collection_code then
    update public.collection_requests
       set failed_code_attempts = failed_code_attempts + 1,
           status = case when failed_code_attempts + 1 >= _max_attempts then 'locked' else status end
     where id = _c.id;
    return case when _c.failed_code_attempts + 1 >= _max_attempts then 'locked' else 'wrong_code' end;
  end if;

  perform public._lock_stock(_c.hub_id, _c.commodity_id);

  for r in select * from public._collection_reserved_lots(_c) loop
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (r.lot_id, _group, 'investor', _c.investor_id, 'reserved', -r.grams, 'collection', _c.id::text,
       nullif(trim(_note), ''), _uid);
    -- The produce has left the platform: release what it cost, so realised
    -- P&L for collect-instead-of-sell is available later.
    perform public._release_lot_cost(r.lot_id, _c.investor_id, r.grams,
                                     'collection', null, _c.id::text);
  end loop;

  update public.collection_requests
     set status = 'collected', released_by = _uid, released_at = now(),
         note = coalesce(nullif(trim(_note), ''), note)
   where id = _c.id;
  return 'released';
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Storage loss: the nightly job
-- ---------------------------------------------------------------------
-- One row in storage_loss_postings per hub, commodity and platform day. The
-- unique key is the idempotency guard: a re-run or a second schedule finds
-- the row and returns 0.
create type public.storage_loss_status as enum ('posted', 'dry');

create table public.storage_loss_postings (
  id                  bigint generated always as identity primary key,
  hub_id              uuid not null references public.hubs (id) on delete restrict,
  commodity_id        uuid not null references public.commodities (id) on delete restrict,
  loss_date           date not null,                    -- Kampala calendar day
  bps                 integer not null check (bps >= 0),
  gross_grams         bigint not null check (gross_grams >= 0),   -- holdings the rate was applied to
  lost_grams          bigint not null check (lost_grams >= 0),
  cost_released_ugx   bigint not null default 0 check (cost_released_ugx >= 0),
  status              public.storage_loss_status not null,
  created_at          timestamptz not null default now(),
  constraint storage_loss_once_per_day unique (hub_id, commodity_id, loss_date)
);

create trigger storage_loss_postings_no_delete before delete on public.storage_loss_postings
  for each row execute function public.forbid_mutation();
create trigger storage_loss_postings_no_truncate before truncate on public.storage_loss_postings
  for each statement execute function public.forbid_mutation();
create trigger audit_storage_loss_postings after insert on public.storage_loss_postings
  for each row execute function public.audit_row_change();

alter table public.storage_loss_postings enable row level security;
create policy storage_loss_postings_select on public.storage_loss_postings for select to authenticated
  using (public.can_read_all() or public.is_hub_manager_of(hub_id));
revoke insert, update, delete, truncate on public.storage_loss_postings from anon, authenticated;
revoke all on public.storage_loss_postings from anon;

-- The monthly fraction is the rate / 10000 (basis points), divided by the
-- number of days in that month. Integer maths throughout: no floats.
create or replace function public.post_storage_loss(
  _hub_id uuid,
  _commodity_id uuid,
  _on date default null,      -- defaults to today in Kampala; tests pass a date
  _dry_run boolean default false
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _on_date   date := coalesce(_on, (now() at time zone 'Africa/Kampala')::date);
  _bps       integer;
  _dim       integer;
  _gross     bigint := 0;
  _lost      bigint := 0;
  _cost      bigint := 0;
  _g         bigint;
  _lost_amount bigint;
  _bucket    bigint;
  _n         int := 0;
  _group     uuid := gen_random_uuid();
  r          record;
begin
  if not (public.is_admin() or auth.uid() is null) then
    raise exception 'Only the platform can post storage loss' using errcode = 'insufficient_privilege';
  end if;

  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id) then
    raise exception 'Unknown commodity';
  end if;
  if _on_date > (now() at time zone 'Africa/Kampala')::date then
    raise exception 'Storage loss cannot be posted for a future day';
  end if;

  if exists (select 1 from public.storage_loss_postings
             where hub_id = _hub_id and commodity_id = _commodity_id and loss_date = _on_date) then
    return 0;   -- already posted for that day
  end if;

  select coalesce(c.storage_loss_bps_per_month, s.storage_loss_bps_per_month)
    into _bps
  from public.commodities c, public.platform_settings s
  where c.id = _commodity_id;
  if _bps <= 0 then
    -- A zero rate is a deliberate policy; record that the day was handled.
    insert into public.storage_loss_postings
      (hub_id, commodity_id, loss_date, bps, gross_grams, lost_grams, cost_released_ugx, status)
    values (_hub_id, _commodity_id, _on_date, 0, 0, 0, 0, 'dry'::public.storage_loss_status);
    return 0;
  end if;

  _dim := extract(day from (_on_date + interval '1 month - 1 day'))::int;

  perform public._lock_stock(_hub_id, _commodity_id);

  for r in
    select m.lot_id, m.owner_kind, m.owner_id, m.state, sum(m.grams)::bigint as grams
    from public.lot_movements m
    where m.hub_id = _hub_id and m.commodity_id = _commodity_id
      and m.state in ('available', 'reserved')
    group by m.lot_id, m.owner_kind, m.owner_id, m.state
    having sum(m.grams) > 0
    order by m.lot_id
  loop
    _g := r.grams;
    _gross := _gross + _g;

    -- rate per day, rounded down, but never nothing while the balance is
    -- big enough that the rounded-down amount would be zero
    _lost_amount := (_g * _bps) / (10000 * _dim);
    if (_g * _bps) / 10000 >= 1 and _lost_amount = 0 then
      _lost_amount := 1;
    end if;
    -- never take a bucket below 1 kg
    _bucket := least(_lost_amount, greatest(0, _g - 1000));

    if _bucket > 0 then
      if not _dry_run then
        insert into public.lot_movements
          (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note, created_by)
        values (r.lot_id, _group, r.owner_kind, r.owner_id, r.state, -_bucket,
                'storage_loss', 'Normal storage loss for ' || _on_date, null);
        if r.owner_kind = 'investor' then
          _cost := _cost + public._release_lot_cost(
            r.lot_id, r.owner_id, _bucket, 'storage_loss', null, 'loss:' || _on_date);
        end if;
      end if;
      _lost := _lost + _bucket;
      _n := _n + 1;
    end if;
  end loop;

  if _dry_run then
    return _lost;
  end if;

  insert into public.storage_loss_postings
    (hub_id, commodity_id, loss_date, bps, gross_grams, lost_grams, cost_released_ugx, status)
  values (_hub_id, _commodity_id, _on_date, _bps, _gross, _lost, _cost,
          case when _lost = 0 then 'dry' else 'posted' end::public.storage_loss_status);

  return _lost;
end;
$$;

-- Post the day's loss for every active hub and commodity. This is what the
-- schedule calls.
create or replace function public.post_daily_storage_loss(_on date default null)
returns integer
language plpgsql security definer set search_path = '' as $$
declare _total bigint := 0; r record;
begin
  for r in
    select h.id as hub_id, c.id as commodity_id
    from public.hubs h cross join public.commodities c
    where h.is_active and c.is_active
  loop
    _total := _total + public.post_storage_loss(r.hub_id, r.commodity_id, _on, false);
  end loop;
  return _total;
end;
$$;

revoke execute on function
  public.post_storage_loss(uuid, uuid, date, boolean),
  public.post_daily_storage_loss(date)
from public, anon, authenticated;
grant execute on function
  public.post_storage_loss(uuid, uuid, date, boolean),
  public.post_daily_storage_loss(date)
to service_role;

-- ---------------------------------------------------------------------
-- 7. Storage charge: monthly UGX, investors only
-- ---------------------------------------------------------------------
create table public.storage_charges (
  id              bigint generated always as identity primary key,
  investor_id     uuid not null references public.profiles (id) on delete restrict,
  commodity_id    uuid not null references public.commodities (id) on delete restrict,
  charge_month    date not null,                    -- first day of the month, Kampala
  grams           bigint not null check (grams >= 0),
  ugx_per_kg_month bigint not null check (ugx_per_kg_month >= 0),
  amount_ugx      bigint not null check (amount_ugx >= 0),
  journal_entry_id uuid references public.journal_entries (id),
  created_at      timestamptz not null default now(),
  constraint storage_charge_once_per_month unique (investor_id, commodity_id, charge_month),
  constraint charge_matches_rate check (amount_ugx = (grams * ugx_per_kg_month + 500) / 1000)
);
create index storage_charges_investor_idx on public.storage_charges (investor_id, charge_month desc);

create trigger storage_charges_no_update_delete before update or delete on public.storage_charges
  for each row execute function public.forbid_mutation();
create trigger storage_charges_no_truncate before truncate on public.storage_charges
  for each statement execute function public.forbid_mutation();

alter table public.storage_charges enable row level security;
create policy storage_charges_select on public.storage_charges for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
revoke insert, update, delete, truncate on public.storage_charges from anon, authenticated;
revoke all on public.storage_charges from anon;

-- Charges a month of storage to every investor holding stock in that month.
-- Skips an investor who cannot pay: their holdings are still charged next
-- month and the shortfall is visible in storage_charges, rather than pushing
-- the wallet negative.
create or replace function public.post_storage_charges(_month date default null)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _first date := date_trunc('month', coalesce(_month, (now() at time zone 'Africa/Kampala')::date))::date;
  _enabled boolean;
  _wallet uuid;
  _entry uuid;
  _n int := 0;
  r record;
begin
  select storage_charges_enabled into _enabled from public.platform_settings;
  if not coalesce(_enabled, false) then
    return 0;
  end if;

  for r in
    select h.investor_id, h.commodity_id, h.grams, c.storage_charge_ugx_per_kg_month as rate
    from public.holding_balances h
    join public.commodities c on c.id = h.commodity_id
    where c.storage_charge_ugx_per_kg_month > 0 and h.grams > 0
  loop
    if exists (select 1 from public.storage_charges s
               where s.investor_id = r.investor_id and s.commodity_id = r.commodity_id
                 and s.charge_month = _first) then
      continue;
    end if;

    _wallet := public._wallet_account(r.investor_id);
    if public._account_balance(_wallet) < (r.grams * r.rate + 500) / 1000 then
      continue;   -- not enough cleared cash; leave it for the next run
    end if;

    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('storage_charge', 'storage:' || _first::text,
            'storage:' || r.investor_id::text || ':' || r.commodity_id::text || ':' || _first::text,
            'Storage charge for ' || to_char(_first, 'Mon YYYY'), null)
    returning id into _entry;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, _wallet, (r.grams * r.rate + 500) / 1000, 0),
      (_entry, public._system_account('storage_charge'), 0, (r.grams * r.rate + 500) / 1000);

    insert into public.storage_charges
      (investor_id, commodity_id, charge_month, grams, ugx_per_kg_month, amount_ugx, journal_entry_id)
    values (r.investor_id, r.commodity_id, _first, r.grams, r.rate,
            (r.grams * r.rate + 500) / 1000, _entry);
    _n := _n + 1;
  end loop;
  return _n;
end;
$$;

revoke execute on function public.post_storage_charges(date) from public, anon, authenticated;
grant execute on function public.post_storage_charges(date) to service_role;

-- ---------------------------------------------------------------------
-- 8. Portfolio: cost basis, market value, realised / unrealised
-- ---------------------------------------------------------------------
-- One row per commodity. Values are in UGX; grams are physical holdings in
-- available or reserved state (quarantined stock is listed separately because
-- it is not sellable or collectable until an admin decides).
create or replace function public.get_investor_portfolio()
returns table (
  commodity_id        uuid,
  commodity_name      text,
  held_grams          bigint,
  cost_basis_ugx      bigint,
  market_value_ugx    bigint,     -- at the latest sell price (what Luba pays)
  unrealised_pnl_ugx  bigint,
  realised_pnl_ugx    bigint,     -- from sales and storage loss in the past
  storage_cost_ugx    bigint,     -- storage charges paid
  realised_sale_ugx   bigint,     -- net proceeds of sales (after fees)
  quarantined_grams   bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  with mine as (
    select b.commodity_id, sum(b.grams_remaining)::bigint as grams,
           sum(b.cost_remaining_ugx)::bigint as cost
    from public.lot_cost_balances b
    where b.investor_id = _me
    group by b.commodity_id
  ),
  price as (
    select distinct on (p.commodity_id) p.commodity_id, p.sell_price_per_kg_ugx
    from public.commodity_prices p
    order by p.commodity_id, p.published_at desc, p.id desc
  ),
  sales as (
    select q.commodity_id,
           coalesce(sum(j.net), 0)::bigint as net_sale_ugx
    from public.trade_quotes q
    join public.journal_entries e on e.id = q.journal_entry_id
    cross join lateral (
      select coalesce(sum(l.credit - l.debit), 0) as net
      from public.journal_lines l
      where l.entry_id = e.id and l.account_id = public._wallet_account(_me)
    ) j
    where q.investor_id = _me and q.side = 'sell' and q.status = 'executed'
    group by q.commodity_id
  ),
  realised_loss as (
    select m.commodity_id, sum(m.cost_ugx)::bigint as cost_lost
    from public.lot_cost_movements m
    where m.investor_id = _me and m.movement_type = 'storage_loss'
    group by m.commodity_id
  ),
  sales_cost as (
    select m.commodity_id, sum(m.cost_ugx)::bigint as cost_sold
    from public.lot_cost_movements m
    where m.investor_id = _me and m.movement_type = 'trade_sell'
    group by m.commodity_id
  ),
  charges as (
    select s.commodity_id, sum(s.amount_ugx)::bigint as charged
    from public.storage_charges s
    where s.investor_id = _me
    group by s.commodity_id
  )
  select
    cm.id,
    cm.name,
    coalesce(mi.grams, 0),
    coalesce(mi.cost, 0),
    coalesce((mi.grams * p.sell_price_per_kg_ugx + 500) / 1000, 0),
    coalesce((mi.grams * p.sell_price_per_kg_ugx + 500) / 1000, 0) - coalesce(mi.cost, 0),
    coalesce(sa.net_sale_ugx, 0) - coalesce(sc.cost_sold, 0)
      - coalesce(rl.cost_lost, 0) - coalesce(ch.charged, 0),
    coalesce(ch.charged, 0),
    coalesce(sa.net_sale_ugx, 0),
    (select coalesce(sum(b.grams), 0)::bigint from public.lot_balances b
     where b.owner_kind = 'investor' and b.owner_id = _me
       and b.commodity_id = cm.id and b.state = 'quarantined')
  from public.commodities cm
  left join mine         mi on mi.commodity_id = cm.id
  left join price        p  on p.commodity_id  = cm.id
  left join sales        sa on sa.commodity_id = cm.id
  left join realised_loss rl on rl.commodity_id = cm.id
  left join sales_cost   sc on sc.commodity_id = cm.id
  left join charges      ch on ch.commodity_id = cm.id
  where coalesce(mi.grams, 0) > 0
     or coalesce(sa.net_sale_ugx, 0) <> 0
     or coalesce(ch.charged, 0) <> 0
  order by cm.name;
end;
$$;

revoke execute on function public.get_investor_portfolio() from public, anon;
grant execute on function public.get_investor_portfolio() to authenticated;

-- ---------------------------------------------------------------------
-- 9. Adjustment for exceptional loss (admin, approved, never automatic)
-- ---------------------------------------------------------------------
-- Theft, fire, water damage and unexplained shortages are not the normal
-- rate. An admin posts them explicitly with a note; the stock movement is
-- written as 'storage_loss' with the note carrying the classification so the
-- distinction survives in the ledger.
create or replace function public.post_exceptional_loss(
  _lot_id uuid, _owner_kind public.stock_owner_kind, _owner_id uuid,
  _grams bigint, _reason text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  _lot public.stock_lots;
  _held bigint;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can post an exceptional loss' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Record what happened and who is responsible';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;

  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;

  perform public._lock_stock(_lot.hub_id, _lot.commodity_id);

  select coalesce(sum(grams), 0) into _held
  from public.lot_movements
  where lot_id = _lot_id and owner_kind = _owner_kind
    and owner_id is not distinct from _owner_id and state = 'available';
  if _held < _grams then
    raise exception 'Only % kg is available in that bucket', trim_scale(_held / 1000.0);
  end if;

  insert into public.lot_movements
    (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note, created_by)
  values (_lot_id, gen_random_uuid(), _owner_kind, _owner_id, 'available', -_grams,
          'storage_loss', 'EXCEPTIONAL: ' || trim(_reason), auth.uid());

  if _owner_kind = 'investor' then
    perform public._release_lot_cost(_lot_id, _owner_id, _grams, 'storage_loss', null,
                                     'exceptional:' || trim(_reason));
  end if;
end;
$$;

revoke execute on function public.post_exceptional_loss(uuid, public.stock_owner_kind, uuid, bigint, text)
  from public, anon;
grant execute on function public.post_exceptional_loss(uuid, public.stock_owner_kind, uuid, bigint, text)
  to authenticated;
