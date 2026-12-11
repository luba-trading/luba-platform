-- =====================================================================
-- What a consignment farmer is owed
-- =====================================================================
-- A consignment farmer is not paid at the door: they are paid from the sale, and
-- their price is agreed at that point. The schema had nowhere to record that
-- price, and it was not a missing field:
--
--   * `receive_delivery` refuses a farmer price on a consignment
--     ("the farmer is paid from the sale"), and
--   * `stock_lots` is append-only, so `farmer_price_per_kg_ugx` could never be
--     set after intake either.
--
--   => a consignment lot could not be priced by any route, so a farmer payout
--      could never be computed. Confirmed against the database before writing
--      this: both statements fail.
--
-- The price belongs beside the lot rather than on it, for the same reason cost
-- basis went into its own ledger: a lot is a fact about produce arriving, and a
-- price is a decision that can be revisited, corrected and disagreed with. Both
-- rows are append-only; a correction is a new version, never an edit.
--
-- Back-dating is deliberate and is the point of versioning: the price for
-- January's deliveries is usually agreed in February, so it has to apply to
-- grams that have already moved. Each version therefore names the day it takes
-- effect from and the day it was agreed, which are different things.
-- =====================================================================

create table public.farmer_prices (
  id                    bigint generated always as identity primary key,
  lot_id                uuid not null references public.stock_lots (id) on delete restrict,
  farmer_id             uuid not null references public.farmers (id) on delete restrict,
  commodity_id          uuid not null references public.commodities (id) on delete restrict,
  price_per_kg_ugx      bigint not null check (price_per_kg_ugx > 0),
  -- First day this price applies to. Lets a February agreement cover January.
  effective_from        date not null,
  agreed_on             date not null default (now() at time zone 'Africa/Kampala')::date,
  agreed_by             uuid not null references public.profiles (id) on delete restrict,
  note                  text,
  created_at            timestamptz not null default now(),
  -- A price cannot take effect before the produce existed.
  constraint effective_not_before_delivery check (effective_from >= '2020-01-01')
);
create index farmer_prices_lot_idx on public.farmer_prices (lot_id, effective_from desc, id desc);
create index farmer_prices_farmer_idx on public.farmer_prices (farmer_id, effective_from desc);

-- Append-only, like every other ledger here.
create trigger farmer_prices_no_update_delete before update or delete on public.farmer_prices
  for each row execute function public.forbid_mutation();
create trigger farmer_prices_no_truncate before truncate on public.farmer_prices
  for each statement execute function public.forbid_mutation();
create trigger audit_farmer_prices after insert on public.farmer_prices
  for each row execute function public.audit_row_change();

alter table public.farmer_prices enable row level security;

-- A farmer can see what they were offered and when. Hub staff and admins too.
create policy farmer_prices_select on public.farmer_prices for select to authenticated
  using (
    public.can_read_all()
    or exists (
      select 1 from public.farmers f
      where f.id = farmer_prices.farmer_id and f.user_id = auth.uid()
    )
    or exists (
      select 1 from public.stock_lots l
      where l.id = farmer_prices.lot_id and public.is_hub_manager_of(l.hub_id)
    )
  );

revoke all on public.farmer_prices from anon, authenticated;
grant select on public.farmer_prices to authenticated;

-- ---------------------------------------------------------------------
-- Latest price per lot
-- ---------------------------------------------------------------------
create view public.farmer_lot_prices
with (security_invoker = true) as
select distinct on (p.lot_id)
       p.lot_id, p.farmer_id, p.commodity_id, p.price_per_kg_ugx,
       p.effective_from, p.agreed_on, p.agreed_by, p.note
from public.farmer_prices p
order by p.lot_id, p.effective_from desc, p.id desc;

-- ---------------------------------------------------------------------
-- Recording a price
-- ---------------------------------------------------------------------
-- The price a farmer is owed is money, so it is set through one function that
-- records who set it, when it takes effect and why. Re-pricing is allowed and is
-- the normal correction path; the earlier version stays on the record.
create or replace function public.set_farmer_price(
  _lot_id       uuid,
  _price_per_kg bigint,
  _effective_from date default null,
  _note         text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  _lot       public.stock_lots;
  _from      date;
  _delivered date;
  _id        bigint;
begin
  if not (public.is_admin() or public.has_role('hub_manager')) then
    raise exception 'Only a hub manager or admin can set a farmer price'
      using errcode = 'insufficient_privilege';
  end if;

  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then
    raise exception 'Lot not found';
  end if;
  if not (public.is_admin() or public.is_hub_manager_of(_lot.hub_id)) then
    raise exception 'You can only price produce at your own hub'
      using errcode = 'insufficient_privilege';
  end if;
  if _lot.arrangement <> 'consignment' then
    raise exception 'Only consignment produce has a farmer price agreed later — an outright purchase is paid at the door';
  end if;
  if _lot.farmer_id is null then
    raise exception 'This lot names no farmer';
  end if;

  _delivered := (_lot.received_at at time zone 'Africa/Kampala')::date;
  _from := coalesce(_effective_from,
                    greatest(
                      (date_trunc('month', (now() at time zone 'Africa/Kampala')::date
                                  - interval '1 month'))::date,
                      _delivered));
  if _price_per_kg is null or _price_per_kg <= 0 then
    raise exception 'Enter a price above zero';
  end if;
  -- A silent re-price is how disputes start, so require the reason first: it is
  -- the more useful message when both problems are present.
  if exists (select 1 from public.farmer_prices where lot_id = _lot_id)
     and coalesce(trim(_note), '') = '' then
    raise exception 'This lot already has a price — record why it is being changed';
  end if;
  if _from < _delivered then
    raise exception 'A price cannot take effect before the produce was delivered (delivered %)',
      _delivered;
  end if;

  insert into public.farmer_prices
    (lot_id, farmer_id, commodity_id, price_per_kg_ugx, effective_from, agreed_by, note)
  values (_lot_id, _lot.farmer_id, _lot.commodity_id, _price_per_kg, _from,
          auth.uid(), nullif(trim(_note), ''))
  returning id into _id;

  -- A delivery priced the old way (a price written onto the lot) is still
  -- honoured by get_farmer_payables; this keeps the two in step going forward.
  if _lot.farmer_price_per_kg_ugx is distinct from _price_per_kg then
    insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
    values (auth.uid(), 'INSERT', 'farmer_price_set',
            _lot_id::text,
            jsonb_build_object('agreed_price_on_lot', _lot.farmer_price_per_kg_ugx),
            jsonb_build_object('price_per_kg_ugx', _price_per_kg,
                               'effective_from', _from,
                               'note', nullif(trim(_note), '')));
  end if;

  return _id;
end;
$$;

revoke execute on function public.set_farmer_price(uuid, bigint, date, text) from public, anon;
grant  execute on function public.set_farmer_price(uuid, bigint, date, text) to authenticated;

comment on function public.set_farmer_price(uuid, bigint, date, text) is
  'Agrees what a consignment farmer is owed per kg for one lot. Append-only: '
  'a change is a new version with a reason, effective-dated so a February price can cover January.';

-- ---------------------------------------------------------------------
-- What is owed, using the latest agreed price
-- ---------------------------------------------------------------------
-- Replaces the version from ...240900. The difference is where the price comes
-- from: the agreed price per lot (with the price recorded on the lot itself as a
-- fallback for anything priced before this table existed), never a guess.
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
  )
  select h.farmer_id,
         f.full_name,
         f.phone,
         min(hb.name)::text,
         sum(h.grams)::bigint,
         sum(case when h.ppk is not null then h.grams else 0 end)::bigint,
         sum(case when h.ppk is not null then (h.grams * h.ppk + 500) / 1000 else 0 end)::bigint,
         count(distinct case when h.ppk is null then h.lot_id end)::int,
         coalesce((
           select public._account_balance(a.id)
           from public.money_accounts a
           where a.account_type = 'farmer_payable' and a.farmer_id = h.farmer_id
         ), 0)::bigint
  from held h
  join public.farmers f on f.id = h.farmer_id
  left join public.hubs hb on hb.id = h.hub_id
  group by h.farmer_id, f.full_name, f.phone
  order by f.full_name;
end;
$$;

revoke execute on function public.get_farmer_payables() from public, anon;
grant  execute on function public.get_farmer_payables() to authenticated;

-- ---------------------------------------------------------------------
-- A farmer's own view, with the price they were given
-- ---------------------------------------------------------------------
-- The shape changed (a price now has an agreed-on date), and Postgres cannot
-- change a function's return type in place.
drop function if exists public.get_my_farmer_deliveries();

create function public.get_my_farmer_deliveries()
returns table (
  lot_code        text,
  commodity       text,
  hub             text,
  quality_grade   text,
  accepted_grams  bigint,
  held_grams      bigint,
  price_per_kg    bigint,
  price_agreed_on date,
  received_at     timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _farmer uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  select f.id into _farmer from public.farmers f
   where f.user_id = _me
      or (f.user_id is null
          and f.phone is not null
          and f.phone = (select p.phone from public.profiles p where p.id = _me))
   order by f.user_id nulls last
   limit 1;
  if _farmer is null then
    return;
  end if;

  return query
  select l.lot_code, c.name, h.name, l.quality_grade,
         l.accepted_grams,
         coalesce(sum(m.grams), 0)::bigint,
         coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx),
         fp.agreed_on,
         l.received_at
  from public.stock_lots l
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  left join public.lot_movements m
    on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
  left join public.farmer_lot_prices fp on fp.lot_id = l.id
  where l.farmer_id = _farmer and l.arrangement = 'consignment'
  group by l.id, c.name, h.name, fp.price_per_kg_ugx, fp.agreed_on
  order by l.received_at desc;
end;
$$;

revoke execute on function public.get_my_farmer_deliveries() from public, anon;
grant  execute on function public.get_my_farmer_deliveries() to authenticated;
