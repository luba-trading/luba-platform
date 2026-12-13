-- Richer purchase agreement / terms capture on delivery lots (Workstream 1)
-- ------------------------------------------------------------------------
-- Captures agreement reference and commercial/quality/delivery/payment terms
-- at intake so outright and consignment purchases keep their terms with the lot.

alter table public.stock_lots
  add column if not exists agreement_reference text,
  add column if not exists payment_terms text,
  add column if not exists quality_terms text,
  add column if not exists delivery_terms text,
  add column if not exists agreement_notes text;

create or replace function public.receive_delivery(
  _client_request_id    uuid,
  _hub_id               uuid,
  _commodity_id         uuid,
  _arrangement          public.supply_arrangement,
  _accepted_grams       bigint,
  _quarantined_grams    bigint default 0,
  _rejected_grams       bigint default 0,
  _farmer_id            uuid default null,
  _quality_grade        text default null,
  _rejection_reason     text default null,
  _farmer_price_per_kg  bigint default null,
  _reference            text default null,
  _agreement_reference  text default null,
  _payment_terms        text default null,
  _quality_terms        text default null,
  _delivery_terms       text default null,
  _agreement_notes      text default null
) returns public.stock_lots
language plpgsql security definer set search_path = ''
as $$
declare
  _lot    public.stock_lots;
  _owner  public.stock_owner_kind;
  _group  uuid := gen_random_uuid();
  _hub    text;
  _com    text;
  _seq    int;
  _accepted    bigint := coalesce(_accepted_grams, 0);
  _quarantined bigint := coalesce(_quarantined_grams, 0);
  _rejected    bigint := coalesce(_rejected_grams, 0);
begin
  if not (public.is_hub_manager_of(_hub_id) or public.is_admin()) then
    raise exception 'Not allowed to receive deliveries at this hub' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  perform public._lock_stock(_hub_id, _commodity_id);

  -- double tap / retry: return the lot already recorded
  select * into _lot from public.stock_lots
   where received_by = auth.uid() and client_request_id = _client_request_id;
  if found then
    return _lot;
  end if;

  select code into _hub from public.hubs where id = _hub_id and is_active;
  if not found then raise exception 'Hub not found or inactive'; end if;
  select code into _com from public.commodities where id = _commodity_id;
  if not found then raise exception 'Unknown commodity'; end if;

  if _accepted < 0 or _quarantined < 0 or _rejected < 0 or _accepted + _quarantined + _rejected = 0 then
    raise exception 'Enter the accepted, quarantined and rejected quantities';
  end if;
  if _rejected > 0 and coalesce(trim(_rejection_reason), '') = '' then
    raise exception 'Give a reason for the rejected quantity';
  end if;
  if _arrangement = 'consignment' and _farmer_id is null then
    raise exception 'A consignment must name the farmer who owns it';
  end if;
  if _farmer_id is not null and not exists (select 1 from public.farmers where id = _farmer_id) then
    raise exception 'The selected person is not registered as a farmer';
  end if;
  if _arrangement = 'consignment' and _farmer_price_per_kg is not null then
    raise exception 'Consignment stock has no purchase price; the farmer is paid from the sale';
  end if;
  if _farmer_price_per_kg is not null and _farmer_price_per_kg <= 0 then
    raise exception 'The farmer price must be positive';
  end if;

  -- HUB-COMMODITY-YYMMDD-NN, numbered per hub, commodity and Kampala day
  select count(*) + 1 into _seq from public.stock_lots
   where hub_id = _hub_id and commodity_id = _commodity_id
     and lot_code !~ '-OPENING$'
     and (received_at at time zone 'Africa/Kampala')::date = (now() at time zone 'Africa/Kampala')::date;

  insert into public.stock_lots (
    lot_code, hub_id, commodity_id, arrangement, farmer_id, quality_grade,
    delivered_grams, accepted_grams, quarantined_grams, rejected_grams, rejection_reason,
    farmer_price_per_kg_ugx, reference, received_by, client_request_id,
    agreement_reference, payment_terms, quality_terms, delivery_terms, agreement_notes)
  values (
    _hub || '-' || _com || '-' || to_char(now() at time zone 'Africa/Kampala', 'YYMMDD') || '-' || lpad(_seq::text, 2, '0'),
    _hub_id, _commodity_id, _arrangement, _farmer_id, nullif(trim(_quality_grade), ''),
    _accepted + _quarantined + _rejected, _accepted, _quarantined, _rejected, nullif(trim(_rejection_reason), ''),
    _farmer_price_per_kg, nullif(trim(_reference), ''), auth.uid(), _client_request_id,
    nullif(trim(coalesce(_agreement_reference,'')), ''),
    nullif(trim(coalesce(_payment_terms,'')), ''),
    nullif(trim(coalesce(_quality_terms,'')), ''),
    nullif(trim(coalesce(_delivery_terms,'')), ''),
    nullif(trim(coalesce(_agreement_notes,'')), ''))
  returning * into _lot;

  _owner := case when _arrangement = 'consignment' then 'farmer' else 'luba' end;

  if _accepted > 0 then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, created_by)
    values (_lot.id, _group, _owner, case when _owner = 'farmer' then _farmer_id end, 'available', _accepted, 'intake', auth.uid());
  end if;
  if _quarantined > 0 then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, created_by)
    values (_lot.id, _group, _owner, case when _owner = 'farmer' then _farmer_id end, 'quarantined', _quarantined, 'intake', auth.uid());
  end if;

  return _lot;
end;
$$;

-- Update list_hub_lots to expose agreement/terms.
drop function if exists public.list_hub_lots(uuid, int);
create or replace function public.list_hub_lots(_hub_id uuid, _limit int default 30)
returns table (
  id uuid, lot_code text, commodity_id uuid, arrangement public.supply_arrangement,
  farmer_name text, quality_grade text, delivered_grams bigint, accepted_grams bigint,
  quarantined_grams bigint, rejected_grams bigint, rejection_reason text,
  farmer_price_per_kg_ugx bigint, reference text, received_by_name text, received_at timestamptz,
  still_quarantined_grams bigint,
  agreement_reference text, payment_terms text, quality_terms text, delivery_terms text, agreement_notes text
)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.lot_code, l.commodity_id, l.arrangement,
         f.full_name, l.quality_grade, l.delivered_grams, l.accepted_grams,
         l.quarantined_grams, l.rejected_grams, l.rejection_reason,
         l.farmer_price_per_kg_ugx, l.reference, coalesce(r.full_name, r.email), l.received_at,
         coalesce((select sum(m.grams) from public.lot_movements m
                   where m.lot_id = l.id and m.state = 'quarantined'), 0)::bigint,
         l.agreement_reference, l.payment_terms, l.quality_terms, l.delivery_terms, l.agreement_notes
  from public.stock_lots l
  left join public.farmers f on f.id = l.farmer_id
  left join public.profiles r on r.id = l.received_by
  where l.hub_id = _hub_id
    and (public.can_read_all() or public.is_hub_manager_of(_hub_id))
  order by l.received_at desc, l.lot_number desc
  limit least(greatest(coalesce(_limit, 30), 1), 200);
$$;

revoke all on function public.list_hub_lots(uuid, int) from public, anon, authenticated;
grant execute on function public.list_hub_lots(uuid, int) to authenticated;
