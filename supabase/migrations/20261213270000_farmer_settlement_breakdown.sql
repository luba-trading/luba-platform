-- Farmer settlement statement: expose adjustment breakdown
-- --------------------------------------------------------
-- Adds settlement adjustment totals (commissions/charges/deductions/credits)
-- so the statement explains the final payable balance.

drop function if exists public.get_my_farmer_settlement_statement();
drop function if exists public.get_farmer_settlement_statement(uuid);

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
  settlement_deductions_ugx bigint,
  settlement_credits_ugx bigint,
  settlement_adjustments_net_ugx bigint,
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
  adjustments as (
    select
      coalesce(sum(case when a.direction = 'deduction' then a.amount_ugx else 0 end), 0)::bigint as deductions_ugx,
      coalesce(sum(case when a.direction = 'credit' then a.amount_ugx else 0 end), 0)::bigint as credits_ugx
    from public.farmer_settlement_adjustments a
    where a.farmer_id = _farmer_id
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
    adjustments.deductions_ugx,
    adjustments.credits_ugx,
    (adjustments.credits_ugx - adjustments.deductions_ugx)::bigint,
    acct.balance_ugx::bigint
  from consignment, obligations, payouts, adjustments, acct;
end;
$$;

revoke all on function public.get_farmer_settlement_statement(uuid) from public, anon;
grant execute on function public.get_farmer_settlement_statement(uuid) to authenticated;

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
  settlement_deductions_ugx bigint,
  settlement_credits_ugx bigint,
  settlement_adjustments_net_ugx bigint,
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
