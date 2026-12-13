-- Commercial sale stock allocation/dispatch linkage (Workstream 3)
-- ----------------------------------------------------------------
-- Links fulfilled commercial sales to inventory movements so sold stock is
-- actually removed from available hub inventory (FIFO, audited).

alter type public.lot_movement_type add value if not exists 'commercial_sale';

create table if not exists public.commercial_sale_allocations (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.commercial_sales(id) on delete restrict,
  lot_id uuid not null references public.stock_lots(id) on delete restrict,
  owner_kind public.stock_owner_kind not null,
  owner_id uuid,
  grams bigint not null check (grams > 0),
  movement_group uuid not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  constraint commercial_sale_allocations_owner_shape check ((owner_kind = 'luba') = (owner_id is null))
);

alter table public.commercial_sale_allocations enable row level security;
drop policy if exists commercial_sale_allocations_select on public.commercial_sale_allocations;
create policy commercial_sale_allocations_select on public.commercial_sale_allocations
  for select to authenticated using (public.is_admin() or public.can_read_all());
drop policy if exists commercial_sale_allocations_no_write on public.commercial_sale_allocations;
create policy commercial_sale_allocations_no_write on public.commercial_sale_allocations
  for all to authenticated using (false) with check (false);

revoke all on public.commercial_sale_allocations from anon, authenticated;
grant select on public.commercial_sale_allocations to authenticated;

create index if not exists commercial_sale_allocations_sale_idx on public.commercial_sale_allocations(sale_id);
create index if not exists commercial_sale_allocations_lot_idx on public.commercial_sale_allocations(lot_id);

drop trigger if exists trg_audit_commercial_sale_allocations on public.commercial_sale_allocations;
create trigger trg_audit_commercial_sale_allocations after insert or update or delete on public.commercial_sale_allocations
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_commercial_sale_allocations on public.commercial_sale_allocations;
create trigger trg_no_delete_commercial_sale_allocations before delete on public.commercial_sale_allocations
  for each row execute function public.forbid_mutation();

-- Allocate (dispatch) available stock for a fulfilled Luba-owned commercial sale.
-- FIFO by lot received_at/lot_number within the sale's hub+commodity.
create or replace function public._allocate_commercial_sale(_sale_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _sale public.commercial_sales;
  _left bigint;
  _take bigint;
  _group uuid := gen_random_uuid();
  _available_total bigint;
  r record;
begin
  select * into _sale from public.commercial_sales where id = _sale_id for update;
  if not found then raise exception 'Commercial sale not found'; end if;
  if _sale.status <> 'fulfilled' then
    raise exception 'Only fulfilled commercial sales allocate stock';
  end if;
  if exists (select 1 from public.commercial_sale_allocations a where a.sale_id = _sale.id) then
    raise exception 'Stock has already been allocated for this commercial sale';
  end if;
  if _sale.hub_id is null then
    raise exception 'A dispatch hub is required to allocate stock for a commercial sale';
  end if;
  if _sale.ownership_source <> 'luba' then
    raise exception 'Automatic stock allocation currently supports Luba-owned stock only';
  end if;

  select coalesce(sum(m.grams), 0)::bigint into _available_total
  from public.lot_movements m
  join public.stock_lots l on l.id = m.lot_id
  where l.hub_id = _sale.hub_id
    and l.commodity_id = _sale.commodity_id
    and m.owner_kind = 'luba' and m.owner_id is null
    and m.state = 'available';

  if _available_total < _sale.quantity_grams then
    raise exception 'Insufficient available Luba stock at this hub (% kg available, % kg requested)',
      round(_available_total / 1000.0, 3), round(_sale.quantity_grams / 1000.0, 3);
  end if;

  -- Serialize allocations for the same hub+commodity stock pool.
  perform 1 from public.stock_lots l
  where l.hub_id = _sale.hub_id and l.commodity_id = _sale.commodity_id
  order by l.lot_number
  for update;

  _left := _sale.quantity_grams;
  for r in
    select m.lot_id, sum(m.grams)::bigint as grams
    from public.lot_movements m
    join public.stock_lots l on l.id = m.lot_id
    where l.hub_id = _sale.hub_id
      and l.commodity_id = _sale.commodity_id
      and m.owner_kind = 'luba' and m.owner_id is null
      and m.state = 'available'
    group by m.lot_id, l.received_at, l.lot_number
    having sum(m.grams) > 0
    order by l.received_at, l.lot_number
  loop
    exit when _left <= 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements (
      lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by
    ) values (
      r.lot_id, _group, 'luba', null, 'available', -_take, 'commercial_sale',
      'commercial_sale:' || _sale.id::text,
      'Commercial sale dispatch (' || _sale.buyer_name || ')',
      _sale.created_by
    );
    insert into public.commercial_sale_allocations (sale_id, lot_id, owner_kind, owner_id, grams, movement_group, created_by)
    values (_sale.id, r.lot_id, 'luba', null, _take, _group, _sale.created_by);
    _left := _left - _take;
  end loop;

  if _left > 0 then
    raise exception 'Stock allocation race: % g remaining', _left;
  end if;
end;
$$;

-- Recreate fulfil_bulk_offer with stock allocation linkage.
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
  if _ownership_source = 'luba' and _hub_id is null then
    raise exception 'Select a dispatch hub so stock can be allocated for this sale';
  end if;
  if _hub_id is not null and not exists (select 1 from public.hubs h where h.id = _hub_id) then
    raise exception 'Hub not found';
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

  if _ownership_source = 'luba' then
    perform public._allocate_commercial_sale(_sale.id);
  end if;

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

-- Recreate manual commercial sale with stock allocation linkage.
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
  if _ownership_source = 'luba' and _hub_id is null then
    raise exception 'Select a dispatch hub so stock can be allocated for this sale';
  end if;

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

  if _ownership_source = 'luba' then
    perform public._allocate_commercial_sale(_sale.id);
  end if;

  return _sale;
end;
$$;

revoke all on function public.record_manual_commercial_sale(uuid,uuid,text,text,numeric,bigint,public.stock_owner_kind,uuid,text,text) from public, anon, authenticated;
grant execute on function public.record_manual_commercial_sale(uuid,uuid,text,text,numeric,bigint,public.stock_owner_kind,uuid,text,text) to authenticated;

-- List allocations for a sale (reporting).
create or replace function public.list_commercial_sale_allocations(_sale_id uuid)
returns table (
  id uuid,
  sale_id uuid,
  lot_id uuid,
  lot_code text,
  owner_kind public.stock_owner_kind,
  grams bigint,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.sale_id, a.lot_id, l.lot_code, a.owner_kind, a.grams, a.created_at
  from public.commercial_sale_allocations a
  join public.stock_lots l on l.id = a.lot_id
  where a.sale_id = _sale_id
    and (public.is_admin() or public.can_read_all())
  order by a.created_at, a.id;
$$;

revoke all on function public.list_commercial_sale_allocations(uuid) from public, anon, authenticated;
grant execute on function public.list_commercial_sale_allocations(uuid) to authenticated;
