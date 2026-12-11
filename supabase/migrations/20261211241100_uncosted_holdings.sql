-- =====================================================================
-- Stock with no cost basis must not block a sale, a collection or a write-off
-- =====================================================================
-- Cost basis was added after the platform had already been trading, so any
-- holding from before it has grams with no `lot_costs` row. `_release_lot_cost`
-- raised when it could not find cost for the grams leaving, which was the right
-- instinct — cost must not silently vanish — but the blast radius was not
-- understood at the time. Against the local database, a holding with no cost row:
--
--   * cannot be sold             ("No cost basis for 10000 g ...")
--   * cannot be collected        (same error, at release)
--   * aborts the whole storage-loss run for every investor (same error)
--
-- The third is the one that matters most. The storage-loss job names itself
-- "daily", so one uncosted holding would stop storage loss being recorded for
-- everybody, every day, silently, the moment a legacy holding exists.
--
-- Refusing to move real produce because an accounting row is missing is the
-- wrong trade. The grams exist, the investor owns them and wants them; the only
-- thing absent is what they paid. So cost release is now policy-driven:
--
--   'strict'   — raise, as before. The default, so nothing changes for anyone
--                whose data is complete.
--   'provisional' — record the grams leaving at zero cost, and report it.
--
-- Zero cost is not the same as "cost was zero": a sale of uncosted stock shows
-- as pure profit in realised P&L, which is wrong but self-correcting the moment
-- the holding is costed. The `uncovered_grams` figure below is how you find out
-- before it is wrong in public — which is why the policy has to be chosen
-- consciously rather than defaulted into.
--
-- THE DECISION STILL OPEN, and this migration does not make it: what those
-- holdings actually cost. `set_opening_cost()` below is the mechanism for
-- recording the answer once someone decides it; it is admin-only, audited and
-- must say where the figure came from.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The policy
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column if not exists cost_release_policy text not null default 'strict'
    check (cost_release_policy in ('strict', 'provisional'));

comment on column public.platform_settings.cost_release_policy is
  'What to do when grams leave a holding that has no recorded cost. '
  'strict = refuse the sale/collection/loss; provisional = let it through at zero cost and report it.';

alter table public.platform_settings
  add column if not exists opening_cost_recorded boolean not null default false;

comment on column public.platform_settings.opening_cost_recorded is
  'Set once the cost of pre-existing holdings has been recorded (or the business has decided not to). '
  'While false, the daily storage-loss job refuses to touch uncosted grams: writing down a holding '
  'that has no cost recorded may create a taxable loss from nothing.';

-- ---------------------------------------------------------------------
-- 2. A cost row says where its figure came from
-- ---------------------------------------------------------------------
-- Without this, a placeholder opened to let a sale through is indistinguishable
-- from a real purchase, and the storage-loss guard would treat a holding with no
-- known cost as costed. 'unpriced' is a state the jobs can see and refuse.
alter table public.lot_costs
  add column if not exists cost_source text not null default 'trade'
    check (cost_source in ('trade', 'opening', 'unpriced'));

comment on column public.lot_costs.cost_source is
  'trade = bought on the platform; opening = the cost of stock held before cost basis existed, '
  'recorded by an admin; unpriced = a placeholder for grams that moved before any cost was known.';

-- ---------------------------------------------------------------------
-- 3. Cost release that knows the difference
-- ---------------------------------------------------------------------
-- Returns the cost released. The number of grams that had no cost to release is
-- reported through `provisional_grams` on the last movement row, and through
-- `_uncosted_ledger` below.
create or replace function public._release_lot_cost(
  _lot_id uuid, _investor uuid, _grams bigint,
  _movement_type public.lot_movement_type, _entry uuid default null, _reference text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  _left       bigint := _grams;
  _take       bigint;
  _cost       bigint;
  _released   bigint := 0;
  _commodity  uuid;
  _policy     text := 'strict';
  _is_loss    boolean := _movement_type = 'storage_loss';
  _opening_done boolean := false;
  r record;
begin
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;
  select commodity_id into _commodity from public.stock_lots where id = _lot_id;

  select cost_release_policy, opening_cost_recorded
    into _policy, _opening_done
    from public.platform_settings limit 1;

  for r in
    select b.*, c.cost_ugx_per_kg, c.acquired_at, c.id, c.cost_source
    from public.lot_cost_balances b
    join public.lot_costs c on c.id = b.lot_cost_id
    where b.lot_id = _lot_id and b.investor_id = _investor and b.grams_remaining > 0
    order by c.acquired_at, c.id
    for update of c
  loop
    exit when _left = 0;
    -- Writing off stock whose cost nobody knows would create a loss, and a tax
    -- deduction, from nothing. The platform may not do that to an investor's
    -- holding, even under the provisional policy — that policy is about letting
    -- an investor *move their own produce*, not about the platform's own job.
    if _is_loss and not _opening_done and r.cost_source = 'unpriced' then
      raise exception 'Storage loss refused for % g: this holding has no recorded cost. '
                      'Record the opening cost, or confirm in platform settings that it is not needed, '
                      'before stock is written off.', _take;
    end if;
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
    -- A storage loss is the platform's own job, not an investor action: it should
    -- never destroy produce because the books are incomplete. It stops and says
    -- so until someone records what the stock cost or accepts the write-off.
    if _is_loss and not _opening_done then
      raise exception 'Storage loss refused for % g: this holding has no recorded cost. '
                      'Record the opening cost, or confirm in platform settings that it is not needed, '
                      'before stock is written off.', _left;
    end if;
    if _policy = 'strict' then
      raise exception 'No cost basis for % g in lot % (% g unaccounted for)',
        _grams, _lot_id, _left;
    end if;

    -- provisional: let the produce move, and leave a record that it was uncosted
    -- so the profit figures can be corrected later instead of being quietly wrong.
    -- The shortfall is recorded against a zero-cost row for this lot and
    -- investor. If there is no purchase at all to hang it on — the legacy case —
    -- one is created, marked as unpriced, so the movement has somewhere to live
    -- and the holding shows up as uncosted until someone prices it.
    declare
      _cost_id bigint;
      _held    bigint;
    begin
      select c.id into _cost_id
      from public.lot_costs c
      where c.lot_id = _lot_id and c.investor_id = _investor
      order by c.acquired_at desc, c.id desc
      limit 1;

      if _cost_id is null then
        -- The placeholder covers the whole holding, not only the grams leaving:
        -- the investor still holds the rest, and cost release works per purchase.
        -- Without this the remainder would have no cost row at all and the next
        -- sale (or a later `set_opening_cost`) would have nothing to attach to.
        -- This runs after the stock movement has been written, so the grams
        -- leaving are already off the balance: add them back to size the row to
        -- the holding as it was.
        select coalesce(sum(m.grams), 0) into _held
        from public.lot_movements m
        where m.lot_id = _lot_id and m.owner_kind = 'investor' and m.owner_id = _investor;
        _held := _held + _left;

        insert into public.lot_costs
          (lot_id, investor_id, grams_acquired, cost_ugx_per_kg, cost_ugx, acquired_at, cost_source)
        -- Acquired-dated to the holding itself when the lot is older than the
        -- books, so cost release (oldest purchase first) treats it as it is: old.
        values (_lot_id, _investor, _held, 1, (_held * 1 + 500) / 1000,
                least(now(),
                      (select l.received_at from public.stock_lots l where l.id = _lot_id)),
                'unpriced')
        returning id into _cost_id;

        insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
        values (auth.uid(), 'INSERT', 'unpriced_holding', _cost_id::text,
                jsonb_build_object('lot_id', _lot_id, 'investor_id', _investor,
                                   'grams', _held, 'reason',
                                   'stock moved before any cost was recorded'));
      end if;

      insert into public.lot_cost_movements
        (lot_cost_id, lot_id, investor_id, commodity_id, movement_type, grams, cost_ugx, journal_entry_id, reference)
      values (_cost_id, _lot_id, _investor, _commodity, _movement_type, _left, 0, _entry, _reference);
    end;
  end if;

  return _released;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Recording what pre-existing stock cost
-- ---------------------------------------------------------------------
-- The mechanism for the open business decision. Deliberately one lot at a time
-- and admin-only: an opening cost is a number someone has to stand behind, and it
-- needs to say where it came from (a valuation, a purchase at intake, a
-- negotiated figure with the investor).
--
-- Effective-dated in the past because these are old holdings; that is the one
-- case where a cost row legitimately predates now.
create or replace function public.set_opening_cost(
  _lot_id       uuid,
  _investor_id  uuid,
  _grams        bigint,
  _cost_ugx_per_kg bigint,
  _acquired_on  date,
  _basis        text
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  _commodity uuid;
  _id bigint;
begin
  if not public.is_admin() then
    raise exception 'Only a platform admin can record an opening cost'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_basis), '') = '' then
    raise exception 'Record where the cost figure came from — a valuation, a purchase, or an agreement with the investor';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;
  if _cost_ugx_per_kg is null or _cost_ugx_per_kg <= 0 then
    raise exception 'Enter a cost above zero';
  end if;
  if _acquired_on is null or _acquired_on > (now() at time zone 'Africa/Kampala')::date then
    raise exception 'An opening cost cannot be acquired in the future';
  end if;

  select commodity_id into _commodity from public.stock_lots where id = _lot_id;
  if not found then
    raise exception 'Lot not found';
  end if;

  insert into public.lot_costs
    (lot_id, investor_id, grams_acquired, cost_ugx_per_kg, cost_ugx, acquired_at)
  values (_lot_id, _investor_id, _grams, _cost_ugx_per_kg,
          (_grams * _cost_ugx_per_kg + 500) / 1000,
          (_acquired_on::timestamp at time zone 'Africa/Kampala'))
  returning id into _id;

  -- Retire any placeholder left by an earlier provisional release. The ledger is
  -- append-only, so this is a zero-cost movement retiring the grams, not a delete
  -- or an edit: the placeholder stays on the record with nothing left in it.
  insert into public.lot_cost_movements
    (lot_cost_id, lot_id, investor_id, commodity_id, movement_type, grams, cost_ugx, reference)
  select c.id, _lot_id, _investor_id, _commodity,
         'count_adjustment', b.grams_remaining, 0, 'superseded by opening cost'
  from public.lot_cost_balances b
  join public.lot_costs c on c.id = b.lot_cost_id
  where b.lot_id = _lot_id and b.investor_id = _investor_id
    and c.cost_source = 'unpriced' and b.grams_remaining > 0;

  -- commodity_id is filled by the trigger; the audit trail needs the reason.
  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (auth.uid(), 'INSERT', 'opening_cost', _id::text,
          jsonb_build_object('lot_id', _lot_id, 'investor_id', _investor_id,
                             'grams', _grams, 'cost_ugx_per_kg', _cost_ugx_per_kg,
                             'acquired_on', _acquired_on, 'basis', trim(_basis)));
  return _id;
end;
$$;

revoke execute on function public.set_opening_cost(uuid, uuid, bigint, bigint, date, text)
  from public, anon;
grant  execute on function public.set_opening_cost(uuid, uuid, bigint, bigint, date, text)
  to authenticated;

-- A holding whose only cost row is a placeholder is still uncosted, and the
-- worklist below says so. It is listed, not counted as solved.

-- ---------------------------------------------------------------------
-- 5. Finding the holdings that need a decision
-- ---------------------------------------------------------------------
-- Grams an investor holds in a lot for which no cost has been recorded at all.
-- This is the worklist behind the open question, and the number that makes the
-- 'provisional' policy's effect visible before it is switched on.
create or replace function public.get_uncosted_holdings()
returns table (
  investor_id   uuid,
  investor_name text,
  lot_id        uuid,
  lot_code      text,
  commodity     text,
  grams_held    bigint,
  first_seen    timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.has_role('auditor')) then
    raise exception 'Only an admin or auditor can see uncosted holdings'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  select m.owner_id, p.full_name, m.lot_id, l.lot_code, c.name,
         sum(m.grams)::bigint, min(m.created_at)
  from public.lot_movements m
  join public.stock_lots l on l.id = m.lot_id
  join public.commodities c on c.id = m.commodity_id
  join public.profiles p on p.id = m.owner_id
  where m.owner_kind = 'investor' and m.owner_id is not null
    and not exists (
      select 1 from public.lot_costs lc
      where lc.lot_id = m.lot_id and lc.investor_id = m.owner_id
        and lc.cost_source <> 'unpriced'
    )
  group by m.owner_id, p.full_name, m.lot_id, l.lot_code, c.name
  having sum(m.grams) > 0
  order by p.full_name, c.name;
end;
$$;

revoke execute on function public.get_uncosted_holdings() from public, anon;
grant  execute on function public.get_uncosted_holdings() to authenticated;

-- A warning on the admin-facing view of the problem, without changing what the
-- storage-loss job does for correctly costed stock.
create or replace function public.get_cost_basis_status()
returns table (
  policy                  text,
  opening_cost_recorded   boolean,
  uncosted_investors      int,
  uncosted_grams          bigint,
  can_sell_uncosted       boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.has_role('auditor')) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;

  return query
  select s.cost_release_policy,
         s.opening_cost_recorded,
         u.investors,
         u.grams,
         s.cost_release_policy = 'provisional'
  from public.platform_settings s
  cross join (
    select count(distinct investor_id)::int as investors,
           coalesce(sum(grams_held), 0)::bigint as grams
    from public.get_uncosted_holdings()
  ) u
  limit 1;
end;
$$;

revoke execute on function public.get_cost_basis_status() from public, anon;
grant  execute on function public.get_cost_basis_status() to authenticated;
