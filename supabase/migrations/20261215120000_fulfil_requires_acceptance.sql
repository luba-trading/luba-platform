-- An offer can be fulfilled only after an admin has accepted it. Before this, a pending, under-review
-- or negotiating offer could be fulfilled by one admin, taking Luba stock out of a hub.
--
-- The old "decision" constraint also made fulfilling an accepted offer impossible: it allowed a
-- decider only on accepted or rejected offers, but fulfilment moves the status on to `fulfilled`.
-- It now allows the decider to stay on a fulfilled offer. Existing rows already satisfy it.
alter table public.bulk_purchase_offers drop constraint bulk_purchase_offers_decision;
alter table public.bulk_purchase_offers add constraint bulk_purchase_offers_decision check (
  (status not in ('accepted', 'rejected') or (decided_by is not null and decided_at is not null))
  and (decided_by is null or status in ('accepted', 'rejected', 'fulfilled'))
);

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
  if _offer.status <> 'accepted' then
    raise exception 'This offer is % and must be accepted before it can be fulfilled', _offer.status;
  end if;
  if _offer.buyer_id = _me then
    raise exception 'You cannot fulfil your own offer';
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
