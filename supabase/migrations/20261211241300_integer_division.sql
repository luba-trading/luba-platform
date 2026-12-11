-- =====================================================================
-- "Round half up per kg" was silently doing real division on some rows
-- =====================================================================
-- The platform rounds consistently: cents don't exist, so every grams × per-kg
-- figure is computed as
--
--     (grams * price_per_kg + 500) / 1000
--
-- which is round-half-up in *integer* arithmetic. It is not that when `grams` is
-- not an integer type. `sum()` returns `numeric`, even over a bigint column, and
-- numeric division keeps the fraction:
--
--   bigint  : (100000 * 2000 + 500) / 1000  ->  200000
--   numeric : same expression on sum(grams) ->  200000.5
--
-- Found in the hub payables screen: a lot of 100 kg at UGX 2,000/kg reported
-- UGX 200,001 owed to the farmer. The value was then cast to bigint, which
-- rounds half up, so every figure was a shilling over whenever the half landed
-- exactly on .5 — which for whole shillings per kg and whole kilograms is most
-- of the time.
--
-- The same expression is used in the two other payable functions. The storage
-- charge, the portfolio valuation and the trade path use per-row columns and
-- were not affected, but they are cast explicitly here too so the next person to
-- aggregate cannot reintroduce it by accident.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. The per-lot payable, correctly typed
-- ---------------------------------------------------------------------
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
  with held as (
    select l.id, l.lot_code, l.farmer_id, l.commodity_id, l.received_at,
           l.farmer_price_per_kg_ugx,
           -- cast the aggregate, not the result: this is the whole bug
           coalesce(sum(m.grams), 0)::bigint as grams
    from public.stock_lots l
    left join public.lot_movements m
      on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
    where l.hub_id = _hub_id and l.arrangement = 'consignment'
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

-- ---------------------------------------------------------------------
-- 2. The farmer totals, same correction
-- ---------------------------------------------------------------------
create or replace function public.get_farmer_payables()
returns table (
  farmer_id        uuid,
  farmer_name      text,
  phone            text,
  hub_name         text,
  grams_held       bigint,
  priced_grams     bigint,
  owed_ugx         bigint,
  unpriced_lots    int,
  account_balance  bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.has_role('hub_manager')) then
    raise exception 'Not allowed to see farmer payables' using errcode = 'insufficient_privilege';
  end if;

  return query
  with held as (
    select l.farmer_id, l.hub_id, l.id as lot_id,
           coalesce(sum(m.grams), 0)::bigint as grams,
           coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx) as ppk
    from public.stock_lots l
    left join public.lot_movements m
      on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
    left join public.farmer_lot_prices fp on fp.lot_id = l.id
    where l.arrangement = 'consignment'
      and (public.is_admin() or public.is_hub_manager_of(l.hub_id))
    group by l.farmer_id, l.hub_id, l.id, l.farmer_price_per_kg_ugx, fp.price_per_kg_ugx
    having coalesce(sum(m.grams), 0) > 0
  ),
  -- Round each lot, then add: per-lot rounding is what the contract with the
  -- farmer says, and summing first would round a different number.
  valued as (
    select h.*,
           case when h.ppk is not null
                then (h.grams * h.ppk + 500) / 1000
                else 0::bigint end as owed
    from held h
  )
  select v.farmer_id, f.full_name, f.phone, min(hb.name)::text,
         sum(v.grams)::bigint,
         sum(case when v.ppk is not null then v.grams else 0 end)::bigint,
         sum(v.owed)::bigint,
         count(distinct case when v.ppk is null then v.lot_id end)::int,
         coalesce((
           select public._account_balance(a.id)
           from public.money_accounts a
           where a.account_type = 'farmer_payable' and a.farmer_id = v.farmer_id
         ), 0)::bigint
  from valued v
  join public.farmers f on f.id = v.farmer_id
  left join public.hubs hb on hb.id = v.hub_id
  group by v.farmer_id, f.full_name, f.phone
  order by f.full_name;
end;
$$;

revoke execute on function public.get_farmer_payables() from public, anon;
grant  execute on function public.get_farmer_payables() to authenticated;
