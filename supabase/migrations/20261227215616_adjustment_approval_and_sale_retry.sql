-- Settlement adjustments now take two admins, and a retried manual sale is recorded once.

create table public.adjustment_requests (
  id uuid primary key default gen_random_uuid(),
  client_request_id uuid not null unique,
  farmer_id uuid not null references public.farmers(id),
  kind text not null check (kind in ('commission','handling_fee','quality_discount','other_deduction','other_credit')),
  amount_ugx bigint not null check (amount_ugx > 0),
  description text not null,
  reference text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'cancelled')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  adjustment_id uuid references public.farmer_settlement_adjustments(id)
);
alter table public.adjustment_requests enable row level security;
revoke all on public.adjustment_requests from anon, authenticated;
create trigger trg_audit_adjustment_requests after insert or update on public.adjustment_requests
  for each row execute function public.audit_row_change();
create trigger trg_no_delete_adjustment_requests before delete on public.adjustment_requests
  for each row execute function public.forbid_mutation();

create function public.request_farmer_adjustment(
  _client_request_id uuid, _farmer_id uuid, _kind text, _amount_ugx bigint, _description text, _reference text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  _id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can request an adjustment' using errcode = 'insufficient_privilege';
  end if;
  if nullif(trim(coalesce(_description, '')), '') is null then raise exception 'Description is required'; end if;
  if not exists (select 1 from public.farmers where id = _farmer_id) then raise exception 'Farmer not found'; end if;
  insert into public.adjustment_requests
    (client_request_id, farmer_id, kind, amount_ugx, description, reference, requested_by)
  values (_client_request_id, _farmer_id, _kind, _amount_ugx, trim(_description), nullif(trim(_reference), ''), auth.uid())
  on conflict (client_request_id) do nothing;
  select id into _id from public.adjustment_requests
   where client_request_id = _client_request_id and requested_by = auth.uid();
  return _id;
end;
$$;

create function public.review_farmer_adjustment(_request_id uuid, _approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _r public.adjustment_requests;
  _done public.farmer_settlement_adjustments;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide an adjustment' using errcode = 'insufficient_privilege';
  end if;
  select * into _r from public.adjustment_requests where id = _request_id for update;
  if not found or _r.status <> 'pending' then raise exception 'This request is not waiting for a decision'; end if;
  if _approve then
    if _r.requested_by = auth.uid() then
      raise exception 'A different admin must approve this' using errcode = 'insufficient_privilege';
    end if;
    _done := public.record_farmer_settlement_adjustment(
      _r.farmer_id, _r.kind, _r.amount_ugx, _r.description, null, null, _r.reference);
  end if;
  update public.adjustment_requests
     set status = case when _approve then 'approved' else 'cancelled' end,
         decided_by = auth.uid(), decided_at = now(), adjustment_id = _done.id
   where id = _r.id;
end;
$$;

create function public.list_adjustment_requests()
returns table (id uuid, farmer_name text, kind text, amount_ugx bigint, description text, requested_by uuid)
language sql stable security definer set search_path = '' as $$
  select r.id, f.full_name, r.kind, r.amount_ugx, r.description, r.requested_by
    from public.adjustment_requests r join public.farmers f on f.id = r.farmer_id
   where r.status = 'pending' and public.can_read_all()
   order by r.requested_at;
$$;

-- One row per form submission, so a retry after a lost reply returns the first sale.
create table public.commercial_sale_submissions (
  client_request_id uuid primary key,
  sale_id uuid not null references public.commercial_sales(id),
  created_at timestamptz not null default now()
);
alter table public.commercial_sale_submissions enable row level security;
revoke all on public.commercial_sale_submissions from anon, authenticated;

create function public.submit_manual_commercial_sale(
  _client_request_id uuid, _hub_id uuid, _commodity_id uuid, _buyer_name text, _buyer_contact text,
  _quantity_kg numeric, _price_per_kg_ugx bigint, _payment_reference text default null, _notes text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  _sale uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can record commercial sales' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then raise exception 'A request id is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended(_client_request_id::text, 0));
  select sale_id into _sale from public.commercial_sale_submissions where client_request_id = _client_request_id;
  if found then return _sale; end if;
  _sale := (public.record_manual_commercial_sale(_hub_id, _commodity_id, _buyer_name, _buyer_contact,
              _quantity_kg, _price_per_kg_ugx, 'luba', null, _payment_reference, _notes)).id;
  insert into public.commercial_sale_submissions (client_request_id, sale_id) values (_client_request_id, _sale);
  return _sale;
end;
$$;

revoke execute on function
  public.record_farmer_settlement_adjustment(uuid, text, bigint, text, uuid, uuid, text),
  public.record_manual_commercial_sale(uuid, uuid, text, text, numeric, bigint, public.stock_owner_kind, uuid, text, text)
  from public, anon, authenticated;
revoke execute on function
  public.request_farmer_adjustment(uuid, uuid, text, bigint, text, text),
  public.review_farmer_adjustment(uuid, boolean), public.list_adjustment_requests(),
  public.submit_manual_commercial_sale(uuid, uuid, uuid, text, text, numeric, bigint, text, text) from public, anon;
grant execute on function
  public.request_farmer_adjustment(uuid, uuid, text, bigint, text, text),
  public.review_farmer_adjustment(uuid, boolean), public.list_adjustment_requests(),
  public.submit_manual_commercial_sale(uuid, uuid, uuid, text, text, numeric, bigint, text, text) to authenticated;
