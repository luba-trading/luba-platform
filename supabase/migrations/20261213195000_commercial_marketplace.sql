-- Commercial marketplace completion (Workstream 3)
-- ------------------------------------------------
-- Adds negotiated terms on bulk offers and a commercial sale/fulfilment record
-- linking bulk offers (or manual deals) to structured outcomes.

alter type public.bulk_offer_status add value if not exists 'negotiating';
alter type public.bulk_offer_status add value if not exists 'fulfilled';

alter table public.bulk_purchase_offers
  add column if not exists negotiated_quantity_grams bigint check (negotiated_quantity_grams is null or negotiated_quantity_grams > 0),
  add column if not exists negotiated_price_per_kg_ugx bigint check (negotiated_price_per_kg_ugx is null or negotiated_price_per_kg_ugx > 0),
  add column if not exists negotiation_note text,
  add column if not exists fulfilled_at timestamptz,
  add column if not exists fulfilled_by uuid references auth.users(id),
  add column if not exists fulfilment_reference text;

create table if not exists public.commercial_sales (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('bulk_offer','manual')),
  bulk_offer_id uuid references public.bulk_purchase_offers(id) on delete restrict,
  hub_id uuid references public.hubs(id),
  commodity_id uuid not null references public.commodities(id),
  buyer_name text not null,
  buyer_contact text,
  quantity_grams bigint not null check (quantity_grams > 0),
  price_per_kg_ugx bigint not null check (price_per_kg_ugx > 0),
  total_ugx bigint generated always as ((quantity_grams * price_per_kg_ugx + 500) / 1000) stored,
  ownership_source public.stock_owner_kind not null default 'luba',
  owner_id uuid,
  status text not null default 'confirmed' check (status in ('draft','confirmed','fulfilled','cancelled')),
  payment_reference text,
  notes text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  fulfilled_by uuid references auth.users(id),
  fulfilled_at timestamptz,
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  cancel_reason text,
  constraint commercial_sales_owner_shape check ((ownership_source = 'luba') = (owner_id is null))
);

alter table public.commercial_sales enable row level security;
drop policy if exists commercial_sales_select on public.commercial_sales;
create policy commercial_sales_select on public.commercial_sales
  for select to authenticated using (public.is_admin() or public.can_read_all());
drop policy if exists commercial_sales_no_write on public.commercial_sales;
create policy commercial_sales_no_write on public.commercial_sales
  for all to authenticated using (false) with check (false);

revoke all on public.commercial_sales from anon, authenticated;
grant select on public.commercial_sales to authenticated;

create index if not exists commercial_sales_created_idx on public.commercial_sales(created_at desc);
create index if not exists commercial_sales_offer_idx on public.commercial_sales(bulk_offer_id);

drop trigger if exists trg_audit_commercial_sales on public.commercial_sales;
create trigger trg_audit_commercial_sales after insert or update or delete on public.commercial_sales
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_commercial_sales on public.commercial_sales;
create trigger trg_no_delete_commercial_sales before delete on public.commercial_sales
  for each row execute function public.forbid_mutation();

create or replace function public.negotiate_bulk_offer(
  _offer_id uuid,
  _negotiated_quantity_kg numeric,
  _negotiated_price_per_kg_ugx bigint,
  _note text default null
) returns public.bulk_purchase_offers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _offer public.bulk_purchase_offers;
  _row public.bulk_purchase_offers;
  _grams bigint := round(_negotiated_quantity_kg * 1000);
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can negotiate bulk offers' using errcode = 'insufficient_privilege';
  end if;
  select * into _offer from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _offer.status in ('rejected','cancelled','fulfilled') then
    raise exception 'This offer is % and cannot be negotiated', _offer.status;
  end if;
  if _grams is null or _grams <= 0 then raise exception 'Negotiated quantity must be greater than zero'; end if;
  if _negotiated_price_per_kg_ugx is null or _negotiated_price_per_kg_ugx <= 0 then raise exception 'Negotiated price must be greater than zero'; end if;

  update public.bulk_purchase_offers
     set status = 'negotiating',
         negotiated_quantity_grams = _grams,
         negotiated_price_per_kg_ugx = _negotiated_price_per_kg_ugx,
         negotiation_note = nullif(trim(coalesce(_note,'')),''),
         updated_at = now()
   where id = _offer_id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.negotiate_bulk_offer(uuid,numeric,bigint,text) from public, anon, authenticated;
grant execute on function public.negotiate_bulk_offer(uuid,numeric,bigint,text) to authenticated;

create or replace function public.fulfil_bulk_offer(
  _offer_id uuid,
  _hub_id uuid default null,
  _ownership_source public.stock_owner_kind default 'luba',
  _owner_id uuid default null,
  _payment_reference text default null,
  _notes text default null
) returns public.commercial_sales
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _offer public.bulk_purchase_offers;
  _buyer_name text;
  _buyer_contact text;
  _qty bigint;
  _price bigint;
  _sale public.commercial_sales;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can fulfil bulk offers' using errcode = 'insufficient_privilege';
  end if;
  select * into _offer from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _offer.status in ('rejected','cancelled','fulfilled') then
    raise exception 'This offer is % and cannot be fulfilled', _offer.status;
  end if;
  if (_ownership_source = 'luba') <> (_owner_id is null) then
    raise exception 'Owner does not match ownership source';
  end if;

  _qty := coalesce(_offer.negotiated_quantity_grams, _offer.quantity_grams);
  _price := coalesce(_offer.negotiated_price_per_kg_ugx, _offer.offered_price_per_kg_ugx);

  select p.full_name, coalesce(p.phone, p.email) into _buyer_name, _buyer_contact
  from public.profiles p where p.id = _offer.buyer_id;
  _buyer_name := coalesce(nullif(trim(_buyer_name),''), 'Bulk buyer');

  insert into public.commercial_sales (
    source, bulk_offer_id, hub_id, commodity_id, buyer_name, buyer_contact,
    quantity_grams, price_per_kg_ugx, ownership_source, owner_id, status,
    payment_reference, notes, created_by, fulfilled_by, fulfilled_at
  ) values (
    'bulk_offer', _offer.id, _hub_id, _offer.commodity_id, _buyer_name, _buyer_contact,
    _qty, _price, _ownership_source, _owner_id, 'fulfilled',
    nullif(trim(coalesce(_payment_reference,'')),''),
    nullif(trim(coalesce(_notes,'')),''),
    _me, _me, now()
  ) returning * into _sale;

  update public.bulk_purchase_offers
     set status = 'fulfilled',
         fulfilled_at = now(),
         fulfilled_by = _me,
         fulfilment_reference = coalesce(nullif(trim(coalesce(_payment_reference,'')),''), fulfilment_reference),
         admin_note = coalesce(nullif(trim(coalesce(_notes,'')),''), admin_note),
         updated_at = now()
   where id = _offer.id;

  return _sale;
end;
$$;

revoke all on function public.fulfil_bulk_offer(uuid,uuid,public.stock_owner_kind,uuid,text,text) from public, anon, authenticated;
grant execute on function public.fulfil_bulk_offer(uuid,uuid,public.stock_owner_kind,uuid,text,text) to authenticated;

create or replace function public.record_manual_commercial_sale(
  _hub_id uuid,
  _commodity_id uuid,
  _buyer_name text,
  _buyer_contact text,
  _quantity_kg numeric,
  _price_per_kg_ugx bigint,
  _ownership_source public.stock_owner_kind default 'luba',
  _owner_id uuid default null,
  _payment_reference text default null,
  _notes text default null
) returns public.commercial_sales
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _grams bigint := round(_quantity_kg * 1000);
  _sale public.commercial_sales;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can record commercial sales' using errcode = 'insufficient_privilege';
  end if;
  if nullif(trim(coalesce(_buyer_name,'')),'') is null then raise exception 'Buyer name is required'; end if;
  if _grams is null or _grams <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  if _price_per_kg_ugx is null or _price_per_kg_ugx <= 0 then raise exception 'Price must be greater than zero'; end if;
  if (_ownership_source = 'luba') <> (_owner_id is null) then raise exception 'Owner does not match ownership source'; end if;
  if not exists (select 1 from public.commodities c where c.id = _commodity_id) then raise exception 'Commodity not found'; end if;
  if _hub_id is not null and not exists (select 1 from public.hubs h where h.id = _hub_id) then raise exception 'Hub not found'; end if;

  insert into public.commercial_sales (
    source, hub_id, commodity_id, buyer_name, buyer_contact,
    quantity_grams, price_per_kg_ugx, ownership_source, owner_id, status,
    payment_reference, notes, created_by, fulfilled_by, fulfilled_at
  ) values (
    'manual', _hub_id, _commodity_id, trim(_buyer_name), nullif(trim(coalesce(_buyer_contact,'')),''),
    _grams, _price_per_kg_ugx, _ownership_source, _owner_id, 'fulfilled',
    nullif(trim(coalesce(_payment_reference,'')),''),
    nullif(trim(coalesce(_notes,'')),''),
    _me, _me, now()
  ) returning * into _sale;
  return _sale;
end;
$$;

revoke all on function public.record_manual_commercial_sale(uuid,uuid,text,text,numeric,bigint,public.stock_owner_kind,uuid,text,text) from public, anon, authenticated;
grant execute on function public.record_manual_commercial_sale(uuid,uuid,text,text,numeric,bigint,public.stock_owner_kind,uuid,text,text) to authenticated;

create or replace function public.list_commercial_sales(_limit integer default 200)
returns table (
  id uuid,
  source text,
  bulk_offer_id uuid,
  hub_name text,
  commodity_name text,
  buyer_name text,
  buyer_contact text,
  quantity_grams bigint,
  price_per_kg_ugx bigint,
  total_ugx bigint,
  ownership_source public.stock_owner_kind,
  status text,
  payment_reference text,
  notes text,
  created_by_name text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.source, s.bulk_offer_id, h.name, c.name, s.buyer_name, s.buyer_contact,
         s.quantity_grams, s.price_per_kg_ugx, s.total_ugx, s.ownership_source, s.status,
         s.payment_reference, s.notes, p.full_name, s.created_at
  from public.commercial_sales s
  left join public.hubs h on h.id = s.hub_id
  join public.commodities c on c.id = s.commodity_id
  left join public.profiles p on p.id = s.created_by
  where public.is_admin() or public.can_read_all()
  order by s.created_at desc
  limit greatest(1, least(coalesce(_limit,200), 500));
$$;

revoke all on function public.list_commercial_sales(integer) from public, anon, authenticated;
grant execute on function public.list_commercial_sales(integer) to authenticated;

-- Extend existing bulk offer list RPCs to expose negotiated/fulfilment fields.
drop function if exists public.admin_list_bulk_offers(public.bulk_offer_status);
create or replace function public.admin_list_bulk_offers(_status public.bulk_offer_status default null)
returns table (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  status public.bulk_offer_status,
  buyer_id uuid,
  buyer_name text,
  buyer_email text,
  buyer_phone text,
  commodity_name text,
  hub_name text,
  quantity_grams bigint,
  offered_price_per_kg_ugx bigint,
  notes text,
  admin_note text,
  decided_at timestamptz,
  negotiated_quantity_grams bigint,
  negotiated_price_per_kg_ugx bigint,
  negotiation_note text,
  fulfilled_at timestamptz,
  fulfilment_reference text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can view bulk offers' using errcode = 'insufficient_privilege';
  end if;
  return query
  select o.id, o.created_at, o.updated_at, o.status,
         o.buyer_id,
         coalesce(nullif(trim(p.full_name), ''), p.email, 'Buyer'),
         p.email, p.phone,
         c.name, h.name,
         o.quantity_grams, o.offered_price_per_kg_ugx, o.notes, o.admin_note,
         o.decided_at,
         o.negotiated_quantity_grams, o.negotiated_price_per_kg_ugx, o.negotiation_note,
         o.fulfilled_at, o.fulfilment_reference
    from public.bulk_purchase_offers o
    join public.profiles p on p.id = o.buyer_id
    join public.commodities c on c.id = o.commodity_id
    left join public.hubs h on h.id = o.hub_id
   where (_status is null or o.status = _status)
   order by (o.status in ('pending','under_review','negotiating')) desc, o.created_at desc;
end;
$$;
revoke all on function public.admin_list_bulk_offers(public.bulk_offer_status) from public, anon, authenticated;
grant execute on function public.admin_list_bulk_offers(public.bulk_offer_status) to authenticated;

drop function if exists public.get_my_bulk_offers();
create or replace function public.get_my_bulk_offers()
returns table (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  status public.bulk_offer_status,
  commodity_id uuid,
  commodity_name text,
  hub_id uuid,
  hub_name text,
  quantity_grams bigint,
  offered_price_per_kg_ugx bigint,
  notes text,
  admin_note text,
  negotiated_quantity_grams bigint,
  negotiated_price_per_kg_ugx bigint,
  negotiation_note text,
  fulfilment_reference text
)
language plpgsql stable security definer set search_path = ''
as $$
declare _me uuid := auth.uid();
begin
  if _me is null or not public.has_role('bulk_buyer') then
    raise exception 'Only bulk buyers can view bulk offers' using errcode = 'insufficient_privilege';
  end if;
  return query
  select o.id, o.created_at, o.updated_at, o.status,
         o.commodity_id, c.name, o.hub_id, h.name,
         o.quantity_grams, o.offered_price_per_kg_ugx, o.notes, o.admin_note,
         o.negotiated_quantity_grams, o.negotiated_price_per_kg_ugx, o.negotiation_note,
         o.fulfilment_reference
    from public.bulk_purchase_offers o
    join public.commodities c on c.id = o.commodity_id
    left join public.hubs h on h.id = o.hub_id
   where o.buyer_id = _me
   order by o.created_at desc;
end;
$$;
revoke all on function public.get_my_bulk_offers() from public, anon, authenticated;
grant execute on function public.get_my_bulk_offers() to authenticated;
