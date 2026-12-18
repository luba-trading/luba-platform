-- =====================================================================
-- Admin → Money → Farmers: "Could not find the function
-- public.list_hub_consignment_payables without parameters"
-- =====================================================================
-- The Farmers screen asks for consignment payables across every hub
-- (supabase.rpc('list_hub_consignment_payables') with no arguments), but the
-- function only existed as (_hub_id uuid) with no default, so PostgREST could
-- not resolve the call and the screen showed an error and an empty list.
--
-- Fix: give _hub_id a default of null. A hub id still scopes to one hub (hub
-- managers and admins, unchanged). Null means "all hubs" and is admin-only, so a
-- hub manager can never read another hub's payables by omitting the argument.
-- =====================================================================

create or replace function public.list_hub_consignment_payables(_hub_id uuid default null)
returns table (
  lot_id          uuid,
  lot_code        text,
  farmer_id       uuid,
  farmer_name     text,
  farmer_phone    text,
  commodity       text,
  held_grams      bigint,
  price_per_kg    bigint,
  price_agreed_on date,
  owed_ugx        bigint,
  delivered_at    timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _hub_id is null then
    if not public.is_admin() then
      raise exception 'Only an admin can see payables across all hubs'
        using errcode = 'insufficient_privilege';
    end if;
  elsif not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'You can only see payables at a hub you manage'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  with held as (
    select l.id, l.lot_code, l.farmer_id, l.commodity_id, l.received_at,
           l.farmer_price_per_kg_ugx,
           coalesce(sum(m.grams), 0)::bigint as grams
    from public.stock_lots l
    left join public.lot_movements m
      on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
    where (_hub_id is null or l.hub_id = _hub_id) and l.arrangement = 'consignment'
    group by l.id, l.lot_code, l.farmer_id, l.commodity_id, l.received_at, l.farmer_price_per_kg_ugx
    having coalesce(sum(m.grams), 0) > 0
  )
  select h.id, h.lot_code, h.farmer_id, f.full_name, f.phone, c.name,
         h.grams,
         coalesce(fp.price_per_kg_ugx, h.farmer_price_per_kg_ugx),
         fp.agreed_on,
         case when coalesce(fp.price_per_kg_ugx, h.farmer_price_per_kg_ugx) is null then null
              else (h.grams * coalesce(fp.price_per_kg_ugx, h.farmer_price_per_kg_ugx) + 500) / 1000
         end,
         h.received_at
  from held h
  join public.farmers f on f.id = h.farmer_id
  join public.commodities c on c.id = h.commodity_id
  left join public.farmer_lot_prices fp on fp.lot_id = h.id
  order by f.full_name, h.received_at;
end;
$$;

revoke execute on function public.list_hub_consignment_payables(uuid) from public, anon;
grant  execute on function public.list_hub_consignment_payables(uuid) to authenticated;

-- Make PostgREST pick up the new default straight away.
notify pgrst, 'reload schema';
