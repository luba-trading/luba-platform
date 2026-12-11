-- =====================================================================
-- Luba Commodity Trading Platform — 0009 Hub screens
--
--  * receive_delivery and resolve_quarantine take a client request id,
--    so a double tap or retry never records stock twice (rule 5).
--  * Hub managers cannot read other people's profiles (RLS), so names
--    they need (farmers, who received a lot) come through read
--    functions limited to what the screens show.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Idempotent receiving
-- ---------------------------------------------------------------------
alter table public.stock_lots add column client_request_id uuid;
create unique index stock_lots_client_request_uq
  on public.stock_lots (received_by, client_request_id) where client_request_id is not null;

drop function public.receive_delivery(uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text);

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
  _reference            text default null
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
  if _farmer_id is not null and not exists (
       select 1 from public.user_roles where user_id = _farmer_id and role = 'farmer') then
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
    farmer_price_per_kg_ugx, reference, received_by, client_request_id)
  values (
    _hub || '-' || _com || '-' || to_char(now() at time zone 'Africa/Kampala', 'YYMMDD') || '-' || lpad(_seq::text, 2, '0'),
    _hub_id, _commodity_id, _arrangement, _farmer_id, nullif(trim(_quality_grade), ''),
    _accepted + _quarantined + _rejected, _accepted, _quarantined, _rejected, nullif(trim(_rejection_reason), ''),
    _farmer_price_per_kg, nullif(trim(_reference), ''), auth.uid(), _client_request_id)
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

-- ---------------------------------------------------------------------
-- 2. Idempotent quarantine decisions: the client request id becomes the
--    movement_group, so a repeat finds the first decision and stops.
-- ---------------------------------------------------------------------
drop function public.resolve_quarantine(uuid, bigint, boolean, text);

create or replace function public.resolve_quarantine(
  _client_request_id uuid, _lot_id uuid, _grams bigint, _release boolean, _note text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _lot    public.stock_lots;
  _owner  public.stock_owner_kind;
  _owner_id uuid;
  _held   bigint;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide on quarantined stock' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;
  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if _lot.received_by = auth.uid() then
    raise exception 'Someone other than the person who received this lot must decide' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_note), '') = '' then
    raise exception 'Record the reason for the decision';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;

  perform public._lock_stock(_lot.hub_id, _lot.commodity_id);

  if exists (select 1 from public.lot_movements where movement_group = _client_request_id) then
    return;   -- double tap / retry: already decided
  end if;

  _owner := case when _lot.arrangement = 'consignment' then 'farmer' else 'luba' end;
  _owner_id := case when _owner = 'farmer' then _lot.farmer_id end;

  select coalesce(sum(grams), 0) into _held from public.lot_movements
   where lot_id = _lot_id and owner_kind = _owner and owner_id is not distinct from _owner_id and state = 'quarantined';
  if _held < _grams then
    raise exception 'Only % kg of this lot is quarantined', trim_scale(_held / 1000.0);
  end if;

  insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note, created_by)
  values (_lot_id, _client_request_id, _owner, _owner_id, 'quarantined', -_grams,
          case when _release then 'quarantine_release' else 'quarantine_reject' end::public.lot_movement_type,
          trim(_note), auth.uid());

  if _release then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, note, created_by)
    values (_lot_id, _client_request_id, _owner, _owner_id, 'available', _grams, 'quarantine_release', trim(_note), auth.uid());
  end if;
end;
$$;

revoke execute on function
  public.receive_delivery(uuid, uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text),
  public.resolve_quarantine(uuid, uuid, bigint, boolean, text)
from public, anon;
grant execute on function
  public.receive_delivery(uuid, uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text),
  public.resolve_quarantine(uuid, uuid, bigint, boolean, text)
to authenticated;

-- ---------------------------------------------------------------------
-- 3. Read functions
-- ---------------------------------------------------------------------

-- Farmers to pick from when receiving a delivery.
create or replace function public.list_farmers()
returns table (id uuid, full_name text, phone text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.full_name, p.phone
  from public.profiles p
  join public.user_roles r on r.user_id = p.id and r.role = 'farmer'
  where p.is_active
    and (public.can_read_all() or public.has_role('hub_manager'))
  order by p.full_name nulls last;
$$;

-- Recent lots at a hub, with names and what is still quarantined.
create or replace function public.list_hub_lots(_hub_id uuid, _limit int default 30)
returns table (
  id uuid, lot_code text, commodity_id uuid, arrangement public.supply_arrangement,
  farmer_name text, quality_grade text, delivered_grams bigint, accepted_grams bigint,
  quarantined_grams bigint, rejected_grams bigint, rejection_reason text,
  farmer_price_per_kg_ugx bigint, reference text, received_by_name text, received_at timestamptz,
  still_quarantined_grams bigint
)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.lot_code, l.commodity_id, l.arrangement,
         f.full_name, l.quality_grade, l.delivered_grams, l.accepted_grams,
         l.quarantined_grams, l.rejected_grams, l.rejection_reason,
         l.farmer_price_per_kg_ugx, l.reference, coalesce(r.full_name, r.email), l.received_at,
         coalesce((select sum(m.grams) from public.lot_movements m
                   where m.lot_id = l.id and m.state = 'quarantined'), 0)::bigint
  from public.stock_lots l
  left join public.profiles f on f.id = l.farmer_id
  left join public.profiles r on r.id = l.received_by
  where l.hub_id = _hub_id
    and (public.can_read_all() or public.is_hub_manager_of(_hub_id))
  order by l.received_at desc, l.lot_number desc
  limit least(greatest(coalesce(_limit, 30), 1), 200);
$$;

-- Every lot with quarantined stock, for the admin decision queue.
create or replace function public.list_quarantined_lots()
returns table (
  id uuid, lot_code text, hub_id uuid, commodity_id uuid, arrangement public.supply_arrangement,
  farmer_name text, quality_grade text, reference text,
  received_by uuid, received_by_name text, received_at timestamptz, quarantined_grams bigint
)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.lot_code, l.hub_id, l.commodity_id, l.arrangement,
         f.full_name, l.quality_grade, l.reference,
         l.received_by, coalesce(r.full_name, r.email), l.received_at, q.grams
  from (select lot_id, sum(grams)::bigint as grams from public.lot_movements
        where state = 'quarantined' group by lot_id having sum(grams) > 0) q
  join public.stock_lots l on l.id = q.lot_id
  left join public.profiles f on f.id = l.farmer_id
  left join public.profiles r on r.id = l.received_by
  where public.can_read_all()
  order by l.received_at;
$$;

revoke execute on function
  public.list_farmers(), public.list_hub_lots(uuid, int), public.list_quarantined_lots()
from public, anon;
grant execute on function
  public.list_farmers(), public.list_hub_lots(uuid, int), public.list_quarantined_lots()
to authenticated;
