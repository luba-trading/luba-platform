-- =====================================================================
-- The list a hub manager needs to pay farmers
-- =====================================================================
-- `get_farmer_payables()` totals what each farmer is owed, which is the right
-- shape for an admin looking at the whole book and the wrong shape for the
-- person doing the work: to agree a price you need the individual lots, with the
-- price each one currently carries and whether it has one at all.
--
-- `list_hub_lots` cannot serve this. It shows the price written on the lot, which
-- after ...241000 is usually empty — the agreed price lives in `farmer_prices`.
-- Reading it from there is the difference between a screen that lists every
-- farmer as unpriced and one that shows what was actually agreed.
-- =====================================================================

create or replace function public.list_hub_consignment_payables(_hub_id uuid)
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
  if not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'You can only see payables at a hub you manage'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  select l.id,
         l.lot_code,
         l.farmer_id,
         f.full_name,
         f.phone,
         c.name,
         coalesce(sum(m.grams), 0)::bigint,
         coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx),
         fp.agreed_on,
         case when coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx) is null then null
              else (coalesce(sum(m.grams), 0) * coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx) + 500) / 1000
         end::bigint,
         l.received_at
  from public.stock_lots l
  join public.farmers f on f.id = l.farmer_id
  join public.commodities c on c.id = l.commodity_id
  left join public.lot_movements m
    on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
  left join public.farmer_lot_prices fp on fp.lot_id = l.id
  where l.hub_id = _hub_id and l.arrangement = 'consignment'
  group by l.id, l.lot_code, l.farmer_id, f.full_name, f.phone, c.name,
           l.farmer_price_per_kg_ugx, fp.price_per_kg_ugx, fp.agreed_on, l.received_at
  having coalesce(sum(m.grams), 0) > 0
  order by f.full_name, l.received_at;
end;
$$;

revoke execute on function public.list_hub_consignment_payables(uuid) from public, anon;
grant  execute on function public.list_hub_consignment_payables(uuid) to authenticated;

comment on function public.list_hub_consignment_payables(uuid) is
  'Per-lot consignment payables at one hub, with the latest agreed price and '
  'whether the lot still needs one. NULL owed_ugx means no price has been agreed yet.';
