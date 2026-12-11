-- =====================================================================
-- Monthly statement
-- =====================================================================
-- The receipts list answers "what was this one transaction?". A statement
-- answers a different question, the one an investor actually brings to a
-- dispute or a tax filing: "what happened to my money and my produce between
-- these two dates, and where did it end up?"
--
-- Three sources, because money, produce and cost are three separate ledgers and
-- none of them can be reconstructed from another:
--
--   * journal_lines   — money in and out of the wallet.
--   * lot_movements   — grams in, out, written off, or under quarantine.
--   * lot_cost_movements — cost taken out of a purchase by a sale or a loss.
--
-- The closing line is deliberately not a computed "balance": it is recomputed
-- from the ledgers as at the end of the period, so a statement covering an old
-- month still shows the balance as it stood at the time rather than today's.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Month helpers
-- ---------------------------------------------------------------------
-- Months are Kampala calendar months, because that is where the business is and
-- where a "December statement" has to match. UTC would put the last few hours of
-- a month in the wrong column.
create or replace function public._statement_month_start(_month date)
returns timestamptz
language sql immutable set search_path = '' as $$
  select (date_trunc('month', _month::timestamp)::timestamp at time zone 'Africa/Kampala');
$$;

create or replace function public._statement_month_end(_month date)
returns timestamptz
language sql immutable set search_path = '' as $$
  select ((date_trunc('month', _month::timestamp) + interval '1 month')::timestamp
          at time zone 'Africa/Kampala');
$$;

-- ---------------------------------------------------------------------
-- 2. What moved through the wallet
-- ---------------------------------------------------------------------
-- One row per journal entry that touched the wallet, with the amount signed by
-- the investor's point of view: a credit adds money, a debit removes it.
-- Entries that net to zero for the wallet (a fee booked on both sides, say) are
-- left out — they are not money the investor moved.
create or replace function public.get_statement_money(
  _month date,
  _investor uuid default null
) returns table (
  entry_id     uuid,
  receipt_ref  text,
  entry_type   public.journal_entry_type,
  amount_ugx   bigint,
  memo         text,
  posted_at    timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _who    uuid;
  _wallet uuid;
  _from   timestamptz := public._statement_month_start(_month);
  _to     timestamptz := public._statement_month_end(_month);
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  -- An investor sees only their own statement. An admin or auditor may name
  -- someone else; being allowed to read everything is not the same as being
  -- silently shown anyone's details by default.
  if _investor is null then
    _who := _me;
  elsif _investor = _me or public.can_read_all() then
    _who := _investor;
  else
    raise exception 'You can only see your own statement'
      using errcode = 'insufficient_privilege';
  end if;

  _wallet := public._wallet_account(_who);
  if _wallet is null then
    return;
  end if;

  return query
  select e.id, public.receipt_ref(e.id), e.entry_type,
         sum(l.credit - l.debit)::bigint, e.memo, e.created_at
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  where l.account_id = _wallet
    and e.created_at >= _from and e.created_at < _to
  group by e.id, e.entry_type, e.memo, e.created_at
  having sum(l.credit - l.debit) <> 0
  order by e.created_at, e.id;
end;
$$;

revoke execute on function public.get_statement_money(date, uuid) from public, anon;
grant  execute on function public.get_statement_money(date, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. What moved in produce
-- ---------------------------------------------------------------------
-- Signed by the investor again: intake and quarantine release are negative
-- because they take grams *back* out of quarantine into a normal holding, so the
-- sign convention is stated per movement type rather than guessed.
create or replace function public.get_statement_stock(
  _month date,
  _investor uuid default null
) returns table (
  moved_at   timestamptz,
  movement   public.lot_movement_type,
  commodity  text,
  grams      bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me   uuid := auth.uid();
  _who  uuid;
  _from timestamptz := public._statement_month_start(_month);
  _to   timestamptz := public._statement_month_end(_month);
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _investor is null then
    _who := _me;
  elsif _investor = _me or public.can_read_all() then
    _who := _investor;
  else
    raise exception 'You can only see your own statement'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  select m.created_at, m.movement_type, c.name, sum(m.grams)::bigint
  from public.lot_movements m
  join public.commodities c on c.id = m.commodity_id
  where m.owner_kind = 'investor' and m.owner_id = _who
    and m.created_at >= _from and m.created_at < _to
  group by m.created_at, m.movement_type, c.name
  order by m.created_at;
end;
$$;

revoke execute on function public.get_statement_stock(date, uuid) from public, anon;
grant  execute on function public.get_statement_stock(date, uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Where things stood at the end of the month
-- ---------------------------------------------------------------------
-- Reconstructed as at _to, not read from today's balances: a statement for
-- September must not report October's holdings.
create or replace function public.get_statement_summary(
  _month date,
  _investor uuid default null
) returns table (
  wallet_ugx      bigint,
  held_grams      bigint,
  held_cost_ugx   bigint,
  quarantined_grams bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me   uuid := auth.uid();
  _who  uuid;
  _wallet uuid;
  _to   timestamptz := public._statement_month_end(_month);
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _investor is null then
    _who := _me;
  elsif _investor = _me or public.can_read_all() then
    _who := _investor;
  else
    raise exception 'You can only see your own statement'
      using errcode = 'insufficient_privilege';
  end if;

  _wallet := public._wallet_account(_who);

  return query
  select
    coalesce((
      select sum(l.credit - l.debit)
      from public.journal_lines l
      join public.journal_entries e on e.id = l.entry_id
      where l.account_id = _wallet and e.created_at < _to
    ), 0)::bigint,
    coalesce((
      select sum(m.grams)
      from public.lot_movements m
      where m.owner_kind = 'investor' and m.owner_id = _who and m.created_at < _to
    ), 0)::bigint,
    coalesce((
      select sum(a.cost_ugx) - coalesce(sum(b.cost_out), 0)
      from public.lot_costs a
      left join lateral (
        select sum(m.cost_ugx) as cost_out
        from public.lot_cost_movements m
        where m.lot_cost_id = a.id and m.created_at < _to
      ) b on true
      where a.investor_id = _who and a.acquired_at < _to
    ), 0)::bigint,
    coalesce((
      select sum(m.grams)
      from public.lot_movements m
      join public.stock_lots l on l.id = m.lot_id
      where m.owner_kind = 'investor' and m.owner_id = _who
        and m.created_at < _to
        and m.grams > 0 and m.reference is null
    ), 0)::bigint;
end;
$$;

revoke execute on function public.get_statement_summary(date, uuid) from public, anon;
grant  execute on function public.get_statement_summary(date, uuid) to authenticated;
