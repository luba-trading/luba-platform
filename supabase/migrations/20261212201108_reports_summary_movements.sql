-- Additional Module 7 reports: stock movements, farmer settlements, executive summary.
-- Read-only; admin/auditor only.

-- ---------------------------------------------------------------------
-- 1. Stock movements / hub throughput
-- ---------------------------------------------------------------------
-- Reports lot-movement ledger rows (positive grams only, to avoid double-counting
-- the paired ownership/state rows which share a movement_group) grouped by day,
-- hub, commodity, movement type, owner kind and state.
create or replace function public.report_stock_movements(_from date, _to date)
returns table (
  day             date,
  hub_id          uuid,
  commodity_id    uuid,
  movement_type   text,
  owner_kind      text,
  state           text,
  movements       bigint,
  grams_in        bigint,
  grams_out       bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select
    (m.created_at at time zone 'Africa/Kampala')::date as day,
    m.hub_id,
    m.commodity_id,
    m.movement_type::text,
    m.owner_kind::text,
    m.state::text,
    count(*)::bigint as movements,
    coalesce(sum(m.grams) filter (where m.grams > 0), 0)::bigint as grams_in,
    coalesce(sum(-m.grams) filter (where m.grams < 0), 0)::bigint as grams_out
  from public.lot_movements m
  where m.created_at <@ _w
  group by 1, 2, 3, 4, 5, 6
  order by 1 desc, 2, 3, 4, 5, 6;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Farmer procurement & settlement summary
-- ---------------------------------------------------------------------
-- Per farmer: deliveries/lots received in period, quantities, arrangement split,
-- and payout totals (all-time payable context + period payouts).
create or replace function public.report_farmer_settlements(_from date, _to date)
returns table (
  farmer_id           uuid,
  farmer_name         text,
  farmer_phone        text,
  lots_received       bigint,
  outright_lots       bigint,
  consignment_lots    bigint,
  delivered_grams     bigint,
  accepted_grams      bigint,
  rejected_grams      bigint,
  quarantined_grams   bigint,
  payouts_paid_ugx    bigint,
  payouts_paid_count  bigint,
  payouts_pending_ugx bigint,
  last_delivery_at    timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  with lot_rows as (
    select l.*
    from public.stock_lots l
    -- A lot created by a hub transfer is the same delivery moved, not a new delivery.
    where l.received_at <@ _w and l.parent_lot_id is null
  ),
  lot_agg as (
    select
      l.farmer_id,
      count(*)::bigint as lots_received,
      count(*) filter (where l.arrangement = 'outright')::bigint as outright_lots,
      count(*) filter (where l.arrangement = 'consignment')::bigint as consignment_lots,
      coalesce(sum(l.delivered_grams), 0)::bigint as delivered_grams,
      coalesce(sum(l.accepted_grams), 0)::bigint as accepted_grams,
      coalesce(sum(l.rejected_grams), 0)::bigint as rejected_grams,
      coalesce(sum(l.quarantined_grams), 0)::bigint as quarantined_grams,
      max(l.received_at) as last_delivery_at
    from lot_rows l
    where l.farmer_id is not null
    group by l.farmer_id
  ),
  payout_agg as (
    select
      p.farmer_id,
      coalesce(sum(p.amount_ugx) filter (where p.status = 'paid' and p.paid_at <@ _w), 0)::bigint as payouts_paid_ugx,
      count(*) filter (where p.status = 'paid' and p.paid_at <@ _w)::bigint as payouts_paid_count,
      coalesce(sum(p.amount_ugx) filter (where p.status in ('requested','approved')), 0)::bigint as payouts_pending_ugx
    from public.farmer_payouts p
    group by p.farmer_id
  )
  select
    f.id,
    f.full_name,
    f.phone,
    coalesce(a.lots_received, 0),
    coalesce(a.outright_lots, 0),
    coalesce(a.consignment_lots, 0),
    coalesce(a.delivered_grams, 0),
    coalesce(a.accepted_grams, 0),
    coalesce(a.rejected_grams, 0),
    coalesce(a.quarantined_grams, 0),
    coalesce(pa.payouts_paid_ugx, 0),
    coalesce(pa.payouts_paid_count, 0),
    coalesce(pa.payouts_pending_ugx, 0),
    a.last_delivery_at
  from public.farmers f
  left join lot_agg a on a.farmer_id = f.id
  left join payout_agg pa on pa.farmer_id = f.id
  where a.farmer_id is not null or pa.farmer_id is not null
  order by coalesce(a.last_delivery_at, f.created_at) desc, f.full_name;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Executive / funder summary (single row for the period)
-- ---------------------------------------------------------------------
create or replace function public.report_executive_summary(_from date, _to date)
returns table (
  period_from date,
  period_to date,
  total_investors bigint,
  new_investors bigint,
  kyc_pending bigint,
  kyc_approved bigint,
  deposits_approved_count bigint,
  deposits_approved_ugx bigint,
  withdrawals_paid_count bigint,
  withdrawals_paid_ugx bigint,
  trades_count bigint,
  trade_buy_grams bigint,
  trade_sell_grams bigint,
  trade_gross_ugx bigint,
  trade_fees_ugx bigint,
  revenue_ugx bigint,
  inventory_grams bigint,
  active_commodities bigint,
  active_hubs bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select
    _from,
    _to,
    (select count(*)::bigint from public.profiles p join public.user_roles ur on ur.user_id = p.id and ur.role = 'investor'),
    (select count(*)::bigint from public.profiles p join public.user_roles ur on ur.user_id = p.id and ur.role = 'investor' where p.created_at <@ _w),
    (select count(*)::bigint from public.kyc_submissions k where k.status = 'pending'),
    (select count(*)::bigint from public.kyc_submissions k where k.status = 'approved' and k.reviewed_at <@ _w),
    -- Deposits come from the money ledger, so Mobile Money and bank deposits are both counted.
    (select count(distinct e.id)::bigint
       from public.journal_entries e
       join public.journal_lines l on l.entry_id = e.id
       join public.money_accounts a on a.id = l.account_id
      where e.entry_type = 'deposit' and a.account_type = 'investor_wallet' and l.credit > 0 and e.created_at <@ _w),
    (select coalesce(sum(l.credit), 0)::bigint
       from public.journal_entries e
       join public.journal_lines l on l.entry_id = e.id
       join public.money_accounts a on a.id = l.account_id
      where e.entry_type = 'deposit' and a.account_type = 'investor_wallet' and e.created_at <@ _w),
    (select count(*)::bigint from public.withdrawal_requests w where w.status = 'paid' and w.decided_at <@ _w),
    (select coalesce(sum(w.amount_ugx), 0)::bigint from public.withdrawal_requests w where w.status = 'paid' and w.decided_at <@ _w),
    (select count(*)::bigint from public.trade_quotes q where q.status = 'executed' and q.executed_at <@ _w),
    (select coalesce(sum(q.grams), 0)::bigint from public.trade_quotes q where q.status = 'executed' and q.side = 'buy' and q.executed_at <@ _w),
    (select coalesce(sum(q.grams), 0)::bigint from public.trade_quotes q where q.status = 'executed' and q.side = 'sell' and q.executed_at <@ _w),
    (select coalesce(sum(q.gross_ugx), 0)::bigint from public.trade_quotes q where q.status = 'executed' and q.executed_at <@ _w),
    (select coalesce(sum(q.fee_ugx), 0)::bigint from public.trade_quotes q where q.status = 'executed' and q.executed_at <@ _w),
    (select coalesce(sum(l.credit - l.debit), 0)::bigint
       from public.journal_lines l
       join public.money_accounts a on a.id = l.account_id
       join public.journal_entries e on e.id = l.entry_id
      where a.account_type in ('fee_revenue', 'storage_charge') and e.created_at <@ _w),
    (select coalesce(sum(b.grams), 0)::bigint from public.lot_balances b),
    (select count(*)::bigint from public.commodities c where c.is_active),
    (select count(*)::bigint from public.hubs h where h.is_active);
end;
$$;

revoke execute on function
  public.report_stock_movements(date, date),
  public.report_farmer_settlements(date, date),
  public.report_executive_summary(date, date)
from public, anon;

grant execute on function
  public.report_stock_movements(date, date),
  public.report_farmer_settlements(date, date),
  public.report_executive_summary(date, date)
to authenticated;
