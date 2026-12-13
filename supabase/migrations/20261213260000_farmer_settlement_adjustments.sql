-- Farmer settlement adjustments (commissions/charges/deductions/credits)
-- ---------------------------------------------------------------------
-- Auditable manual adjustments that post to the farmer payable ledger so the
-- settlement balance reflects commissions, handling fees, quality discounts,
-- or other agreed deductions/credits.

create table if not exists public.farmer_settlement_adjustments (
  id uuid primary key default gen_random_uuid(),
  farmer_id uuid not null references public.farmers(id) on delete restrict,
  lot_id uuid references public.stock_lots(id) on delete restrict,
  hub_id uuid references public.hubs(id) on delete restrict,
  kind text not null check (kind in ('commission','handling_fee','quality_discount','other_deduction','other_credit')),
  direction text not null check (direction in ('deduction','credit')),
  amount_ugx bigint not null check (amount_ugx > 0),
  description text not null,
  reference text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  journal_entry_id uuid references public.journal_entries(id)
);

alter table public.farmer_settlement_adjustments enable row level security;
drop policy if exists farmer_settlement_adjustments_select on public.farmer_settlement_adjustments;
create policy farmer_settlement_adjustments_select on public.farmer_settlement_adjustments
  for select to authenticated
  using (
    public.is_admin() or public.can_read_all() or public.has_role('hub_manager')
    or exists (select 1 from public.farmers f where f.id = farmer_id and f.user_id = auth.uid())
  );
drop policy if exists farmer_settlement_adjustments_no_write on public.farmer_settlement_adjustments;
create policy farmer_settlement_adjustments_no_write on public.farmer_settlement_adjustments
  for all to authenticated using (false) with check (false);

revoke all on public.farmer_settlement_adjustments from anon, authenticated;
grant select on public.farmer_settlement_adjustments to authenticated;

create index if not exists farmer_settlement_adjustments_farmer_idx on public.farmer_settlement_adjustments(farmer_id, created_at desc);

drop trigger if exists trg_audit_farmer_settlement_adjustments on public.farmer_settlement_adjustments;
create trigger trg_audit_farmer_settlement_adjustments after insert or update or delete on public.farmer_settlement_adjustments
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_farmer_settlement_adjustments on public.farmer_settlement_adjustments;
create trigger trg_no_delete_farmer_settlement_adjustments before delete on public.farmer_settlement_adjustments
  for each row execute function public.forbid_mutation();

create or replace function public.record_farmer_settlement_adjustment(
  _farmer_id uuid,
  _kind text,
  _amount_ugx bigint,
  _description text,
  _lot_id uuid default null,
  _hub_id uuid default null,
  _reference text default null
) returns public.farmer_settlement_adjustments
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _f public.farmers;
  _lot public.stock_lots;
  _direction text;
  _acct uuid;
  _entry uuid;
  _row public.farmer_settlement_adjustments;
  _desc text := nullif(trim(coalesce(_description,'')), '');
  _ref text := nullif(trim(coalesce(_reference,'')), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can record settlement adjustments' using errcode = 'insufficient_privilege';
  end if;
  select * into _f from public.farmers where id = _farmer_id;
  if not found then raise exception 'Farmer not found'; end if;
  if _kind not in ('commission','handling_fee','quality_discount','other_deduction','other_credit') then
    raise exception 'Invalid adjustment kind';
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 then
    raise exception 'Amount must be greater than zero';
  end if;
  if _desc is null then
    raise exception 'Description is required';
  end if;
  if _lot_id is not null then
    select * into _lot from public.stock_lots where id = _lot_id;
    if not found then raise exception 'Lot not found'; end if;
    if _lot.farmer_id is distinct from _farmer_id then
      raise exception 'The selected lot belongs to a different farmer';
    end if;
    if _hub_id is null then _hub_id := _lot.hub_id; end if;
  end if;

  _direction := case when _kind = 'other_credit' then 'credit' else 'deduction' end;
  _acct := public._farmer_account(_farmer_id);
  perform 1 from public.money_accounts where id = _acct for update;

  insert into public.journal_entries (entry_type, reference, memo, created_by)
  values ('adjustment', coalesce(_ref, 'farmer-adjustment'), _desc, _me)
  returning id into _entry;

  if _direction = 'deduction' then
    -- Reduce amount owed to farmer: debit farmer_payable, credit fee_revenue.
    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, _acct, _amount_ugx, 0),
      (_entry, public._system_account('fee_revenue'), 0, _amount_ugx);
  else
    -- Increase amount owed to farmer: debit platform_trading, credit farmer_payable.
    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('platform_trading'), _amount_ugx, 0),
      (_entry, _acct, 0, _amount_ugx);
  end if;

  insert into public.farmer_settlement_adjustments (
    farmer_id, lot_id, hub_id, kind, direction, amount_ugx, description, reference, created_by, journal_entry_id
  ) values (
    _farmer_id, _lot_id, _hub_id, _kind, _direction, _amount_ugx, _desc, _ref, _me, _entry
  ) returning * into _row;

  return _row;
end;
$$;

revoke all on function public.record_farmer_settlement_adjustment(uuid,text,bigint,text,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.record_farmer_settlement_adjustment(uuid,text,bigint,text,uuid,uuid,text) to authenticated;

create or replace function public.list_farmer_settlement_adjustments(_farmer_id uuid, _limit integer default 100)
returns table (
  id uuid,
  farmer_id uuid,
  lot_id uuid,
  lot_code text,
  hub_name text,
  kind text,
  direction text,
  amount_ugx bigint,
  description text,
  reference text,
  created_by_name text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.farmer_id, a.lot_id, l.lot_code, h.name, a.kind, a.direction, a.amount_ugx, a.description, a.reference, p.full_name, a.created_at
  from public.farmer_settlement_adjustments a
  left join public.stock_lots l on l.id = a.lot_id
  left join public.hubs h on h.id = a.hub_id
  left join public.profiles p on p.id = a.created_by
  where a.farmer_id = _farmer_id
    and (
      public.is_admin() or public.can_read_all() or public.has_role('hub_manager')
      or exists (select 1 from public.farmers f where f.id = a.farmer_id and f.user_id = auth.uid())
    )
  order by a.created_at desc
  limit greatest(1, least(coalesce(_limit,100), 500));
$$;

revoke all on function public.list_farmer_settlement_adjustments(uuid,integer) from public, anon, authenticated;
grant execute on function public.list_farmer_settlement_adjustments(uuid,integer) to authenticated;

-- Include settlement adjustments in the farmer settlement lines.
create or replace function public.list_farmer_settlement_lines(
  _farmer_id uuid,
  _limit integer default 200
) returns table (
  occurred_at timestamptz,
  line_kind text,
  description text,
  amount_ugx bigint,
  direction text,
  status text,
  reference text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _farmer public.farmers;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _farmer from public.farmers f where f.id = _farmer_id;
  if not found then raise exception 'Farmer not found'; end if;
  if not (public.can_read_all() or public.has_role('hub_manager') or _farmer.user_id = _me) then
    raise exception 'Not allowed to see this farmer settlement' using errcode = 'insufficient_privilege';
  end if;

  return query
  (
    select
      o.created_at as occurred_at,
      case when o.kind = 'outright_credit' then 'outright_credit' else 'consignment_advance' end as line_kind,
      case when o.kind = 'outright_credit'
        then 'Outright credit recorded' || coalesce(' · lot ' || l.lot_code, '') || coalesce(' · ' || c.name, '')
        else 'Consignment advance disbursed' || coalesce(' · ' || c.name, '')
      end as description,
      o.principal_ugx as amount_ugx,
      case when o.kind = 'outright_credit' then 'owed_to_farmer' else 'advance_to_farmer' end as direction,
      o.status::text as status,
      o.reference
    from public.farmer_obligations o
    left join public.stock_lots l on l.id = o.lot_id
    left join public.commodities c on c.id = o.commodity_id
    where o.farmer_id = _farmer_id
  )
  union all
  (
    select
      p.recorded_at as occurred_at,
      'obligation_payment' as line_kind,
      case when o.kind = 'outright_credit' then 'Payment to farmer (outright credit)' else 'Advance recovery/payment record' end
        || coalesce(' · ' || c.name, '') as description,
      p.amount_ugx as amount_ugx,
      'paid_to_farmer' as direction,
      'posted'::text as status,
      p.reference
    from public.farmer_obligation_payments p
    join public.farmer_obligations o on o.id = p.obligation_id
    left join public.commodities c on c.id = o.commodity_id
    where p.farmer_id = _farmer_id
  )
  union all
  (
    select
      coalesce(fp.paid_at, fp.requested_at) as occurred_at,
      'farmer_payout' as line_kind,
      'Farmer payout (' || fp.status::text || ')' as description,
      fp.amount_ugx as amount_ugx,
      'paid_to_farmer' as direction,
      fp.status::text as status,
      fp.payout_reference
    from public.farmer_payouts fp
    where fp.farmer_id = _farmer_id
  )
  union all
  (
    select
      al.created_at as occurred_at,
      'consignment_buyout' as line_kind,
      'Consignment bought out' || coalesce(' · lot ' || l.lot_code, '') || coalesce(' · ' || c.name, '')
        || coalesce(' · ' || trim(to_char((al.new_data->>'grams')::numeric / 1000.0, 'FM9999999990.###')) || ' kg', '') as description,
      coalesce((al.new_data->>'amount_ugx')::bigint, 0) as amount_ugx,
      'owed_to_farmer' as direction,
      'posted'::text as status,
      null::text as reference
    from public.audit_log al
    join public.stock_lots l on l.id::text = al.record_id
    left join public.commodities c on c.id = l.commodity_id
    where al.table_name = 'consignment_buyout'
      and l.farmer_id = _farmer_id
  )
  union all
  (
    select
      a.created_at as occurred_at,
      'settlement_adjustment' as line_kind,
      case a.kind
        when 'commission' then 'Commission'
        when 'handling_fee' then 'Handling fee'
        when 'quality_discount' then 'Quality discount'
        when 'other_deduction' then 'Deduction'
        when 'other_credit' then 'Credit adjustment'
        else a.kind
      end || ' · ' || a.description || coalesce(' · lot ' || l.lot_code, '') as description,
      a.amount_ugx as amount_ugx,
      case when a.direction = 'deduction' then 'deduction_from_farmer' else 'credit_to_farmer' end as direction,
      'posted'::text as status,
      a.reference
    from public.farmer_settlement_adjustments a
    left join public.stock_lots l on l.id = a.lot_id
    where a.farmer_id = _farmer_id
  )
  order by occurred_at desc
  limit greatest(1, least(coalesce(_limit, 200), 500));
end;
$$;

revoke all on function public.list_farmer_settlement_lines(uuid, integer) from public, anon;
grant execute on function public.list_farmer_settlement_lines(uuid, integer) to authenticated;
