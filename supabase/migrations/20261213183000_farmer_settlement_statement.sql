-- Farmer settlement statement (richer summary + timeline lines)
-- -------------------------------------------------------------
-- Extends the settlement view with totals needed for a clear statement:
-- advances taken/outstanding, outright credit recorded/paid/outstanding,
-- ledger balance, consignment held value, and a unified timeline.

create or replace function public.get_farmer_settlement_statement(_farmer_id uuid)
returns table (
  farmer_id uuid,
  farmer_name text,
  farmer_payable_balance_ugx bigint,
  consignment_priced_value_ugx bigint,
  consignment_unpriced_lots integer,
  outright_credit_recorded_ugx bigint,
  outright_credit_paid_ugx bigint,
  outright_credit_outstanding_ugx bigint,
  consignment_advances_taken_ugx bigint,
  consignment_advances_recovered_ugx bigint,
  consignment_advance_outstanding_ugx bigint,
  farmer_payouts_paid_ugx bigint,
  net_amount_due_to_farmer_ugx bigint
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

  if not (
    public.can_read_all()
    or public.has_role('hub_manager')
    or _farmer.user_id = _me
  ) then
    raise exception 'Not allowed to see this farmer settlement' using errcode = 'insufficient_privilege';
  end if;

  return query
  with consignment as (
    select
      coalesce(sum(case when h.ppk is not null then (h.grams * h.ppk + 500) / 1000 else 0 end), 0)::bigint as priced_value_ugx,
      count(distinct case when h.ppk is null then h.lot_id end)::integer as unpriced_lots
    from (
      select l.id as lot_id,
             coalesce(sum(m.grams), 0)::bigint as grams,
             coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx) as ppk
      from public.stock_lots l
      left join public.lot_movements m
        on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
      left join public.farmer_lot_prices fp on fp.lot_id = l.id
      where l.arrangement = 'consignment'
        and l.farmer_id = _farmer_id
      group by l.id, l.farmer_price_per_kg_ugx, fp.price_per_kg_ugx
      having coalesce(sum(m.grams), 0) > 0
    ) h
  ),
  obligations as (
    select
      coalesce(sum(case when o.kind = 'outright_credit' and o.status <> 'cancelled' then o.principal_ugx else 0 end), 0)::bigint as credit_recorded_ugx,
      coalesce(sum(case when o.kind = 'outright_credit' and o.status <> 'cancelled' then o.amount_settled_ugx else 0 end), 0)::bigint as credit_paid_ugx,
      coalesce(sum(case when o.kind = 'outright_credit' and o.status in ('open','partially_settled') then o.principal_ugx - o.amount_settled_ugx else 0 end), 0)::bigint as credit_outstanding_ugx,
      coalesce(sum(case when o.kind = 'consignment_advance' and o.status <> 'cancelled' then o.principal_ugx else 0 end), 0)::bigint as advances_taken_ugx,
      coalesce(sum(case when o.kind = 'consignment_advance' and o.status <> 'cancelled' then o.amount_settled_ugx else 0 end), 0)::bigint as advances_recovered_ugx,
      coalesce(sum(case when o.kind = 'consignment_advance' and o.status in ('open','partially_settled') then o.principal_ugx - o.amount_settled_ugx else 0 end), 0)::bigint as advances_outstanding_ugx
    from public.farmer_obligations o
    where o.farmer_id = _farmer_id
  ),
  payouts as (
    select coalesce(sum(p.amount_ugx), 0)::bigint as paid_ugx
    from public.farmer_payouts p
    where p.farmer_id = _farmer_id and p.status = 'paid'
  ),
  acct as (
    select coalesce((
      select public._account_balance(a.id)
      from public.money_accounts a
      where a.account_type = 'farmer_payable' and a.farmer_id = _farmer_id
    ), 0)::bigint as balance_ugx
  )
  select
    _farmer.id,
    _farmer.full_name,
    acct.balance_ugx,
    consignment.priced_value_ugx,
    consignment.unpriced_lots,
    obligations.credit_recorded_ugx,
    obligations.credit_paid_ugx,
    obligations.credit_outstanding_ugx,
    obligations.advances_taken_ugx,
    obligations.advances_recovered_ugx,
    obligations.advances_outstanding_ugx,
    payouts.paid_ugx,
    acct.balance_ugx::bigint
  from consignment, obligations, payouts, acct;
end;
$$;

revoke all on function public.get_farmer_settlement_statement(uuid) from public, anon;
grant execute on function public.get_farmer_settlement_statement(uuid) to authenticated;

-- Unified timeline lines for a farmer statement.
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
  order by occurred_at desc
  limit greatest(1, least(coalesce(_limit, 200), 500));
end;
$$;

revoke all on function public.list_farmer_settlement_lines(uuid, integer) from public, anon;
grant execute on function public.list_farmer_settlement_lines(uuid, integer) to authenticated;

-- Farmer self-view convenience.
create or replace function public.get_my_farmer_settlement_statement()
returns table (
  farmer_id uuid,
  farmer_name text,
  farmer_payable_balance_ugx bigint,
  consignment_priced_value_ugx bigint,
  consignment_unpriced_lots integer,
  outright_credit_recorded_ugx bigint,
  outright_credit_paid_ugx bigint,
  outright_credit_outstanding_ugx bigint,
  consignment_advances_taken_ugx bigint,
  consignment_advances_recovered_ugx bigint,
  consignment_advance_outstanding_ugx bigint,
  farmer_payouts_paid_ugx bigint,
  net_amount_due_to_farmer_ugx bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _farmer_id uuid;
begin
  if _me is null then raise exception 'Not signed in' using errcode = 'insufficient_privilege'; end if;
  select id into _farmer_id from public.farmers where user_id = _me;
  if _farmer_id is null then raise exception 'No farmer record is linked to this account'; end if;
  return query select * from public.get_farmer_settlement_statement(_farmer_id);
end;
$$;

revoke all on function public.get_my_farmer_settlement_statement() from public, anon;
grant execute on function public.get_my_farmer_settlement_statement() to authenticated;

create or replace function public.list_my_farmer_settlement_lines(_limit integer default 200)
returns table (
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
  _farmer_id uuid;
begin
  if _me is null then raise exception 'Not signed in' using errcode = 'insufficient_privilege'; end if;
  select id into _farmer_id from public.farmers where user_id = _me;
  if _farmer_id is null then raise exception 'No farmer record is linked to this account'; end if;
  return query select * from public.list_farmer_settlement_lines(_farmer_id, _limit);
end;
$$;

revoke all on function public.list_my_farmer_settlement_lines(integer) from public, anon;
grant execute on function public.list_my_farmer_settlement_lines(integer) to authenticated;
