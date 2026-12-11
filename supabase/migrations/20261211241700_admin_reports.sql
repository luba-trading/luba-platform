-- Reports for admins and auditors (Module 7). Read-only: nothing here writes to a ledger.
--
--   report_inventory()                  stock at every hub, by owner and state
--   report_revenue(_from, _to)          income per day, by where it was posted
--   report_trade_volume(_from, _to)     executed trades per commodity and side
--   report_kyc_audit(_from, _to)        every KYC submission with who decided and when
--
-- Dates are Kampala calendar days, inclusive. A range is limited to one year so one
-- request cannot ask the database for everything.

create or replace function public._report_window(_from date, _to date)
returns tstzrange
language plpgsql immutable set search_path = ''
as $$
begin
  if _from is null or _to is null or _to < _from then
    raise exception 'Choose a start date that is not after the end date';
  end if;
  if _to - _from > 366 then
    raise exception 'A report can cover at most one year';
  end if;
  return tstzrange(
    _from::timestamp at time zone 'Africa/Kampala',
    (_to + 1)::timestamp at time zone 'Africa/Kampala',
    '[)');
end;
$$;
revoke execute on function public._report_window(date, date) from public, anon, authenticated;

create or replace function public._assert_can_report()
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can read reports' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function public._assert_can_report() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Stock at every hub. The columns never overlap, so they add up to total_grams.
-- ---------------------------------------------------------------------
create or replace function public.report_inventory()
returns table (
  hub_id              uuid,
  commodity_id        uuid,
  luba_available      bigint,
  farmer_available    bigint,
  investor_available  bigint,
  investor_reserved   bigint,
  other_reserved      bigint,
  quarantined         bigint,
  in_transit          bigint,
  total_grams         bigint
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public._assert_can_report();
  return query
  select b.hub_id, b.commodity_id,
         coalesce(sum(b.grams) filter (where b.state = 'available' and b.owner_kind = 'luba'), 0)::bigint,
         coalesce(sum(b.grams) filter (where b.state = 'available' and b.owner_kind = 'farmer'), 0)::bigint,
         coalesce(sum(b.grams) filter (where b.state = 'available' and b.owner_kind = 'investor'), 0)::bigint,
         coalesce(sum(b.grams) filter (where b.state = 'reserved' and b.owner_kind = 'investor'), 0)::bigint,
         coalesce(sum(b.grams) filter (where b.state = 'reserved' and b.owner_kind <> 'investor'), 0)::bigint,
         coalesce(sum(b.grams) filter (where b.state = 'quarantined'), 0)::bigint,
         coalesce(sum(b.grams) filter (where b.state = 'in_transit'), 0)::bigint,
         sum(b.grams)::bigint
    from public.lot_balances b
   group by b.hub_id, b.commodity_id
  having sum(b.grams) <> 0
   order by b.hub_id, b.commodity_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Income per day. Trade and withdrawal fees post to fee_revenue; monthly storage
-- charges post to their own account. A reversal shows as its own negative row.
-- ---------------------------------------------------------------------
create or replace function public.report_revenue(_from date, _to date)
returns table (
  day          date,
  source       text,     -- the income account: fee_revenue | storage_charge
  entry_type   text,     -- what caused it: trade_buy, trade_sell, withdrawal, storage_charge, reversal...
  revenue_ugx  bigint,
  entries      bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select (e.created_at at time zone 'Africa/Kampala')::date,
         a.account_type::text,
         e.entry_type::text,
         sum(l.credit - l.debit)::bigint,
         count(distinct e.id)::bigint
    from public.journal_lines l
    join public.money_accounts a on a.id = l.account_id
    join public.journal_entries e on e.id = l.entry_id
   where a.account_type in ('fee_revenue', 'storage_charge')
     and e.created_at <@ _w
   group by 1, 2, 3
   order by 1, 2, 3;
end;
$$;

create or replace function public.report_trade_volume(_from date, _to date)
returns table (
  commodity_id  uuid,
  side          text,
  trades        bigint,
  grams         bigint,
  gross_ugx     bigint,
  fee_ugx       bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select q.commodity_id, q.side::text, count(*)::bigint, sum(q.grams)::bigint,
         sum(q.gross_ugx)::bigint, sum(q.fee_ugx)::bigint
    from public.trade_quotes q
   where q.status = 'executed' and q.executed_at <@ _w
   group by q.commodity_id, q.side
   order by q.commodity_id, q.side;
end;
$$;

-- ---------------------------------------------------------------------
-- KYC audit trail: every submission in the range, with the decision and who made it.
-- ---------------------------------------------------------------------
create or replace function public.report_kyc_audit(_from date, _to date)
returns table (
  submission_id    uuid,
  submitted_at     timestamptz,
  applicant_type   text,
  applicant_name   text,
  applicant_email  text,
  status           text,
  reviewed_at      timestamptz,
  reviewer_name    text,
  review_note      text,
  nira_verification_id text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select s.id, s.created_at, s.applicant_type::text, s.full_legal_name, p.email,
         s.status::text, s.reviewed_at, coalesce(r.full_name, r.email), s.review_note,
         s.nira_verification_id
    from public.kyc_submissions s
    left join public.profiles p on p.id = s.investor_id
    left join public.profiles r on r.id = s.reviewed_by
   where s.created_at <@ _w
   order by s.created_at desc;
end;
$$;

revoke execute on function
  public.report_inventory(), public.report_revenue(date, date),
  public.report_trade_volume(date, date), public.report_kyc_audit(date, date)
from public, anon;
grant execute on function
  public.report_inventory(), public.report_revenue(date, date),
  public.report_trade_volume(date, date), public.report_kyc_audit(date, date)
to authenticated;
