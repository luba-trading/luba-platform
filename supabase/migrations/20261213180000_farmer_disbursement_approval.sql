-- Farmer disbursement maker-checker (advances and obligation payments)
-- -------------------------------------------------------------------
-- Consignment advances and outright-credit payments move money out to a
-- farmer. They follow the same two-admin pattern as farmer payouts:
-- one admin requests, a different admin approves (which posts the
-- ledger/disbursement). Cancellation is recorded.

do $$ begin
  create type public.farmer_disbursement_kind as enum ('consignment_advance', 'obligation_payment');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.farmer_disbursement_status as enum ('pending', 'approved', 'cancelled');
exception when duplicate_object then null; end $$;

create table if not exists public.farmer_disbursement_requests (
  id uuid primary key default gen_random_uuid(),
  kind public.farmer_disbursement_kind not null,
  farmer_id uuid not null references public.farmers(id),
  hub_id uuid not null references public.hubs(id),
  lot_id uuid references public.stock_lots(id),
  obligation_id uuid references public.farmer_obligations(id),
  amount_ugx bigint not null check (amount_ugx > 0),
  method public.withdrawal_method not null default 'mobile_money',
  momo_network text,
  momo_number text,
  bank_name text,
  bank_account_number text,
  reference text,
  due_date date,
  note text,
  status public.farmer_disbursement_status not null default 'pending',
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  cancel_reason text,
  result_obligation_id uuid references public.farmer_obligations(id),
  result_payment_id uuid references public.farmer_obligation_payments(id),
  constraint farmer_disbursement_ref_required check (nullif(trim(coalesce(reference,'')), '') is not null),
  constraint farmer_disbursement_decision_check check (
    (status = 'pending' and approved_by is null and approved_at is null and cancelled_by is null)
    or (status = 'approved' and approved_by is not null and approved_at is not null and cancelled_by is null)
    or (status = 'cancelled' and cancelled_by is not null and cancelled_at is not null)
  ),
  constraint farmer_disbursement_kind_shape check (
    (kind = 'consignment_advance' and obligation_id is null)
    or (kind = 'obligation_payment' and obligation_id is not null)
  )
);

alter table public.farmer_disbursement_requests enable row level security;

drop policy if exists farmer_disbursement_requests_select on public.farmer_disbursement_requests;
create policy farmer_disbursement_requests_select on public.farmer_disbursement_requests
  for select to authenticated using (public.is_admin() or public.is_hub_manager_of(hub_id));

drop policy if exists farmer_disbursement_requests_no_direct_insert on public.farmer_disbursement_requests;
create policy farmer_disbursement_requests_no_direct_insert on public.farmer_disbursement_requests
  for insert to authenticated with check (false);
drop policy if exists farmer_disbursement_requests_no_direct_update on public.farmer_disbursement_requests;
create policy farmer_disbursement_requests_no_direct_update on public.farmer_disbursement_requests
  for update to authenticated using (false);
drop policy if exists farmer_disbursement_requests_no_direct_delete on public.farmer_disbursement_requests;
create policy farmer_disbursement_requests_no_direct_delete on public.farmer_disbursement_requests
  for delete to authenticated using (false);

revoke all on public.farmer_disbursement_requests from anon, authenticated;
grant select on public.farmer_disbursement_requests to authenticated;

create index if not exists farmer_disbursement_requests_status_idx
  on public.farmer_disbursement_requests(status, requested_at desc);
create index if not exists farmer_disbursement_requests_farmer_idx
  on public.farmer_disbursement_requests(farmer_id, requested_at desc);

drop trigger if exists trg_audit_farmer_disbursement_requests on public.farmer_disbursement_requests;
create trigger trg_audit_farmer_disbursement_requests
  after insert or update or delete on public.farmer_disbursement_requests
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_farmer_disbursement_requests on public.farmer_disbursement_requests;
create trigger trg_no_delete_farmer_disbursement_requests
  before delete on public.farmer_disbursement_requests
  for each row execute function public.forbid_mutation();
drop trigger if exists trg_no_truncate_farmer_disbursement_requests on public.farmer_disbursement_requests;
create trigger trg_no_truncate_farmer_disbursement_requests
  before truncate on public.farmer_disbursement_requests
  execute function public.forbid_mutation();

-- Request a consignment advance (maker). No money moves until approval.
create or replace function public.request_consignment_advance(
  _farmer_id uuid,
  _hub_id uuid,
  _amount_ugx bigint,
  _lot_id uuid default null,
  _due_date date default null,
  _method public.withdrawal_method default 'mobile_money',
  _momo_network text default null,
  _momo_number text default null,
  _bank_name text default null,
  _bank_account_number text default null,
  _reference text default null,
  _note text default null
) returns public.farmer_disbursement_requests
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _f public.farmers;
  _h public.hubs;
  _row public.farmer_disbursement_requests;
begin
  if not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'Only admins or the hub manager can request a farmer advance' using errcode = 'insufficient_privilege';
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 then raise exception 'Advance amount must be greater than zero'; end if;
  if nullif(trim(coalesce(_reference,'')), '') is null then raise exception 'A payment reference is required'; end if;

  select * into _f from public.farmers where id = _farmer_id;
  if not found then raise exception 'Farmer not found'; end if;
  select * into _h from public.hubs where id = _hub_id;
  if not found then raise exception 'Hub not found'; end if;

  if _method = 'mobile_money' then
    if nullif(trim(coalesce(_momo_network,'')),'') is null or nullif(trim(coalesce(_momo_number,'')),'') is null then
      raise exception 'Mobile money network and number are required';
    end if;
  else
    if nullif(trim(coalesce(_bank_name,'')),'') is null or nullif(trim(coalesce(_bank_account_number,'')),'') is null then
      raise exception 'Bank name and account number are required';
    end if;
  end if;

  insert into public.farmer_disbursement_requests (
    kind, farmer_id, hub_id, lot_id, amount_ugx, method, momo_network, momo_number,
    bank_name, bank_account_number, reference, due_date, note, requested_by
  ) values (
    'consignment_advance', _farmer_id, _hub_id, _lot_id, _amount_ugx, _method,
    nullif(trim(coalesce(_momo_network,'')),''),
    nullif(trim(coalesce(_momo_number,'')),''),
    nullif(trim(coalesce(_bank_name,'')),''),
    nullif(trim(coalesce(_bank_account_number,'')),''),
    nullif(trim(_reference),''), _due_date,
    nullif(trim(coalesce(_note,'')),''), _me
  ) returning * into _row;
  return _row;
end;
$$;

revoke all on function public.request_consignment_advance(uuid,uuid,bigint,uuid,date,public.withdrawal_method,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.request_consignment_advance(uuid,uuid,bigint,uuid,date,public.withdrawal_method,text,text,text,text,text,text) to authenticated;

-- Request an obligation payment (maker). No money moves until approval.
create or replace function public.request_farmer_obligation_payment(
  _obligation_id uuid,
  _amount_ugx bigint,
  _method public.withdrawal_method,
  _momo_network text default null,
  _momo_number text default null,
  _bank_name text default null,
  _bank_account_number text default null,
  _reference text default null,
  _note text default null
) returns public.farmer_disbursement_requests
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o public.farmer_obligations;
  _row public.farmer_disbursement_requests;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can request a farmer obligation payment' using errcode = 'insufficient_privilege';
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 then raise exception 'Payment amount must be greater than zero'; end if;
  if nullif(trim(coalesce(_reference,'')), '') is null then raise exception 'A payment reference is required'; end if;

  select * into _o from public.farmer_obligations where id = _obligation_id for update;
  if not found then raise exception 'Obligation not found'; end if;
  if _o.status in ('settled','cancelled') then raise exception 'This obligation is already %', _o.status; end if;
  if _o.kind <> 'outright_credit' then raise exception 'Only outright credit obligations are paid by this flow'; end if;
  if _amount_ugx > (_o.principal_ugx - _o.amount_settled_ugx) then
    raise exception 'Payment exceeds the outstanding amount (% UGX)', (_o.principal_ugx - _o.amount_settled_ugx);
  end if;

  if _method = 'mobile_money' then
    if nullif(trim(coalesce(_momo_network,'')),'') is null or nullif(trim(coalesce(_momo_number,'')),'') is null then
      raise exception 'Mobile money network and number are required';
    end if;
  else
    if nullif(trim(coalesce(_bank_name,'')),'') is null or nullif(trim(coalesce(_bank_account_number,'')),'') is null then
      raise exception 'Bank name and account number are required';
    end if;
  end if;

  insert into public.farmer_disbursement_requests (
    kind, farmer_id, hub_id, lot_id, obligation_id, amount_ugx, method, momo_network, momo_number,
    bank_name, bank_account_number, reference, note, requested_by
  ) values (
    'obligation_payment', _o.farmer_id, _o.hub_id, _o.lot_id, _o.id, _amount_ugx, _method,
    nullif(trim(coalesce(_momo_network,'')),''),
    nullif(trim(coalesce(_momo_number,'')),''),
    nullif(trim(coalesce(_bank_name,'')),''),
    nullif(trim(coalesce(_bank_account_number,'')),''),
    nullif(trim(_reference),''), nullif(trim(coalesce(_note,'')),''), _me
  ) returning * into _row;
  return _row;
end;
$$;

revoke all on function public.request_farmer_obligation_payment(uuid,bigint,public.withdrawal_method,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.request_farmer_obligation_payment(uuid,bigint,public.withdrawal_method,text,text,text,text,text,text) to authenticated;

-- Approve a disbursement request (checker, different admin). Posts the money movement.
create or replace function public.approve_farmer_disbursement(
  _request_id uuid,
  _decision_note text default null
) returns public.farmer_disbursement_requests
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _r public.farmer_disbursement_requests;
  _o public.farmer_obligations;
  _row public.farmer_disbursement_requests;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can approve a farmer disbursement' using errcode = 'insufficient_privilege';
  end if;

  select * into _r from public.farmer_disbursement_requests where id = _request_id for update;
  if not found then raise exception 'Disbursement request not found'; end if;
  if _r.status <> 'pending' then
    raise exception 'This request is %, not pending', _r.status;
  end if;
  if _r.requested_by = _me then
    raise exception 'A different admin must approve a disbursement you requested' using errcode = 'insufficient_privilege';
  end if;

  if _r.kind = 'consignment_advance' then
    select * into _o from public.record_consignment_advance(
      _r.farmer_id,
      _r.hub_id,
      _r.amount_ugx,
      _r.lot_id,
      _r.due_date,
      _r.method,
      _r.momo_network,
      _r.momo_number,
      _r.bank_name,
      _r.bank_account_number,
      _r.reference,
      coalesce(_r.note, _decision_note)
    );
    update public.farmer_disbursement_requests
       set status = 'approved', approved_by = _me, approved_at = now(),
           note = coalesce(nullif(trim(coalesce(_decision_note,'')), ''), note),
           result_obligation_id = _o.id
     where id = _r.id
     returning * into _row;
    return _row;

  elsif _r.kind = 'obligation_payment' then
    -- pay_farmer_obligation returns the obligation row (not a payment row) in our deployed signature
    perform public.pay_farmer_obligation(
      _r.obligation_id,
      _r.amount_ugx,
      _r.method,
      _r.momo_network,
      _r.momo_number,
      _r.bank_name,
      _r.bank_account_number,
      _r.reference,
      coalesce(_r.note, _decision_note)
    );
    update public.farmer_disbursement_requests
       set status = 'approved', approved_by = _me, approved_at = now(),
           note = coalesce(nullif(trim(coalesce(_decision_note,'')), ''), note),
           result_obligation_id = _r.obligation_id
     where id = _r.id
     returning * into _row;
    return _row;
  end if;

  raise exception 'Unsupported disbursement kind: %', _r.kind;
end;
$$;

revoke all on function public.approve_farmer_disbursement(uuid,text) from public, anon, authenticated;
grant execute on function public.approve_farmer_disbursement(uuid,text) to authenticated;

-- Cancel a pending disbursement request (requester or another admin).
create or replace function public.cancel_farmer_disbursement_request(
  _request_id uuid,
  _reason text
) returns public.farmer_disbursement_requests
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _r public.farmer_disbursement_requests;
  _reason_clean text := nullif(trim(coalesce(_reason,'')), '');
  _row public.farmer_disbursement_requests;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can cancel a farmer disbursement request' using errcode = 'insufficient_privilege';
  end if;
  if _reason_clean is null then raise exception 'Give a reason for cancelling'; end if;

  select * into _r from public.farmer_disbursement_requests where id = _request_id for update;
  if not found then raise exception 'Disbursement request not found'; end if;
  if _r.status <> 'pending' then
    raise exception 'This request is %, not pending', _r.status;
  end if;

  update public.farmer_disbursement_requests
     set status = 'cancelled', cancelled_by = _me, cancelled_at = now(), cancel_reason = _reason_clean
   where id = _r.id
   returning * into _row;
  return _row;
end;
$$;

revoke all on function public.cancel_farmer_disbursement_request(uuid,text) from public, anon, authenticated;
grant execute on function public.cancel_farmer_disbursement_request(uuid,text) to authenticated;

-- List disbursement requests for admin review.
create or replace function public.list_farmer_disbursement_requests(_status public.farmer_disbursement_status default null)
returns table (
  id uuid,
  kind public.farmer_disbursement_kind,
  farmer_id uuid,
  farmer_name text,
  hub_name text,
  commodity_name text,
  obligation_id uuid,
  lot_id uuid,
  amount_ugx bigint,
  method public.withdrawal_method,
  momo_network text,
  momo_number text,
  bank_name text,
  bank_account_number text,
  reference text,
  note text,
  status public.farmer_disbursement_status,
  requested_by uuid,
  requested_by_name text,
  requested_at timestamptz,
  approved_by_name text,
  approved_at timestamptz,
  cancelled_by_name text,
  cancelled_at timestamptz,
  cancel_reason text
)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.kind, r.farmer_id, f.full_name, h.name, c.name,
         r.obligation_id, r.lot_id, r.amount_ugx, r.method, r.momo_network, r.momo_number,
         r.bank_name, r.bank_account_number, r.reference, r.note, r.status,
         r.requested_by, rp.full_name, r.requested_at,
         ap.full_name, r.approved_at,
         cp.full_name, r.cancelled_at, r.cancel_reason
  from public.farmer_disbursement_requests r
  join public.farmers f on f.id = r.farmer_id
  join public.hubs h on h.id = r.hub_id
  left join public.stock_lots l on l.id = r.lot_id
  left join public.commodities c on c.id = coalesce(l.commodity_id, (select o.commodity_id from public.farmer_obligations o where o.id = r.obligation_id))
  left join public.profiles rp on rp.id = r.requested_by
  left join public.profiles ap on ap.id = r.approved_by
  left join public.profiles cp on cp.id = r.cancelled_by
  where (public.is_admin() or public.is_hub_manager_of(r.hub_id))
    and (_status is null or r.status = _status)
  order by case when r.status = 'pending' then 0 else 1 end, r.requested_at desc
  limit 500;
$$;

revoke all on function public.list_farmer_disbursement_requests(public.farmer_disbursement_status) from public, anon, authenticated;
grant execute on function public.list_farmer_disbursement_requests(public.farmer_disbursement_status) to authenticated;
