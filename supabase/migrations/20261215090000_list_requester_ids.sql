-- Return the requester's id so the screen can hide Approve from the person who asked.
-- A return type cannot be changed in place, so each function is dropped and recreated.

drop function public.list_farmer_payouts(uuid);

create or replace function public.list_farmer_payouts(_hub_id uuid default null)
returns table (
  id            uuid,
  farmer_name   text,
  farmer_phone  text,
  hub_name      text,
  amount_ugx    bigint,
  method        public.withdrawal_method,
  destination   text,
  status        public.farmer_payout_status,
  requested_at  timestamptz,
  requested_by_name text,
  approved_by_name  text,
  paid_by_name      text,
  payout_reference  text,
  note          text,
  cancel_reason text,
  requested_by uuid
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  -- A farmer may list their own payouts — they are the one waiting for the
  -- money, and being able to see that a payout has been approved but not paid is
  -- the difference between a productive phone call and an accusation. Everyone
  -- else needs one of the staff roles.
  if not (public.is_admin() or public.has_role('hub_manager')
          or exists (select 1 from public.farmers f where f.user_id = _me)) then
    raise exception 'Not allowed to see farmer payouts' using errcode = 'insufficient_privilege';
  end if;

  return query
  select p.id, f.full_name, f.phone, h.name, p.amount_ugx, p.method,
         case when p.method = 'mobile_money'
              then concat_ws(' ', p.momo_network, p.momo_number)
              else concat_ws(' · ', p.bank_name, p.bank_account_name, p.bank_account_number)
         end,
         p.status, p.requested_at,
         rq.full_name, ap.full_name, pd.full_name,
         p.payout_reference, p.note, p.cancel_reason, p.requested_by
  from public.farmer_payouts p
  join public.farmers f on f.id = p.farmer_id
  join public.hubs h on h.id = p.hub_id
  left join public.profiles rq on rq.id = p.requested_by
  left join public.profiles ap on ap.id = p.approved_by
  left join public.profiles pd on pd.id = p.paid_by
  where (_hub_id is null or p.hub_id = _hub_id)
    and (public.is_admin() or public.is_hub_manager_of(p.hub_id) or f.user_id = _me)
  order by p.created_at desc
  limit 200;
end;
$$;

revoke all on function public.list_farmer_payouts(uuid) from public, anon, authenticated;
grant execute on function public.list_farmer_payouts(uuid) to authenticated;

drop function public.list_outright_credit_requests(public.farmer_credit_request_status);

create or replace function public.list_outright_credit_requests(_status public.farmer_credit_request_status default null)
returns table (
  id uuid,
  lot_id uuid,
  lot_code text,
  farmer_id uuid,
  farmer_name text,
  hub_name text,
  commodity_name text,
  amount_ugx bigint,
  due_date date,
  note text,
  reference text,
  status public.farmer_credit_request_status,
  requested_by_name text,
  requested_at timestamptz,
  approved_by_name text,
  approved_at timestamptz,
  cancel_reason text,
  requested_by uuid
)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.lot_id, l.lot_code, r.farmer_id, f.full_name, h.name, c.name,
         r.amount_ugx, r.due_date, r.note, r.reference, r.status,
         rp.full_name, r.requested_at, ap.full_name, r.approved_at, r.cancel_reason, r.requested_by
  from public.farmer_credit_requests r
  join public.stock_lots l on l.id = r.lot_id
  join public.farmers f on f.id = r.farmer_id
  join public.hubs h on h.id = r.hub_id
  left join public.commodities c on c.id = l.commodity_id
  left join public.profiles rp on rp.id = r.requested_by
  left join public.profiles ap on ap.id = r.approved_by
  where (public.is_admin() or public.can_read_all() or public.is_hub_manager_of(r.hub_id))
    and (_status is null or r.status = _status)
  order by case when r.status = 'pending' then 0 else 1 end, r.requested_at desc
  limit 500;
$$;

revoke all on function public.list_outright_credit_requests(public.farmer_credit_request_status) from public, anon, authenticated;
grant execute on function public.list_outright_credit_requests(public.farmer_credit_request_status) to authenticated;
