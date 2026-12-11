-- =====================================================================
-- Farmers as payees: an account, the produce that backs it, and a way to pay
-- =====================================================================
-- Until now a farmer could deliver produce and had nowhere to be paid. The
-- `farmer_payable` account type existed from the first migration but no account
-- was ever created for one, and no function ever wrote to it:
--
--   * `money_accounts.owner_id` points at `profiles`, and a consignment farmer
--     registered at a hub is a row in `farmers`, not a profile. So there was no
--     account to credit even in principle.
--   * Nothing recorded *which deliveries* the platform still owes money on, so
--     there was nothing to pay against.
--
-- This migration gives a farmer an account and nothing else. It deliberately
-- does not post any money: choosing when a farmer is paid (on sale, on a fixed
-- day, on request) and who may approve it are business decisions, and the
-- ledger should not be guessing at them. What it does provide is the thing
-- those decisions need — a per-farmer payable account and a view of the produce
-- still standing behind it.
--
-- Consignment only. On an outright purchase the farmer is paid at the point of
-- delivery and nothing is owed afterwards; there is no payable to track.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. A payee is a farmer, not only a signed-in user
-- ---------------------------------------------------------------------
-- The original check requires an owner for `investor_wallet` and
-- `farmer_payable` alike, and it has to keep requiring one for a wallet: an
-- investor wallet with no owner is money nobody can reach. A farmer, though, may
-- be a row in `farmers` with no login at all, so the payable is identified by
-- that instead. The column is added first so the constraint can see it.
alter table public.money_accounts
  add column if not exists farmer_id uuid references public.farmers (id) on delete restrict;

alter table public.money_accounts
  drop constraint if exists owner_matches_type;

alter table public.money_accounts
  add constraint owner_matches_type check (
    case account_type
      -- a wallet belongs to a signed-in investor and nothing else
      when 'investor_wallet' then owner_id is not null and farmer_id is null
      -- a payable belongs to a farmer record, and carries the login as well when
      -- that farmer has one, so they can see their own balance
      when 'farmer_payable'  then farmer_id is not null
      -- every other account is a system account with no owner at all
      else owner_id is null and farmer_id is null
    end
  );

create unique index money_accounts_farmer_uq
  on public.money_accounts (farmer_id)
  where farmer_id is not null;

-- The first migration made "one account per type" apply to every ownerless
-- account. That is right for the system accounts (there is one fee revenue
-- account and should never be two) and wrong for farmers: every farmer without
-- an app login is ownerless, so the second such farmer collided with the first.
-- Narrow the index to actual system accounts; farmers are already unique per
-- record by money_accounts_farmer_uq above.
drop index if exists public.money_accounts_system_type_uq;
create unique index money_accounts_system_type_uq
  on public.money_accounts (account_type)
  where owner_id is null and account_type <> 'farmer_payable';

comment on column public.money_accounts.farmer_id is
  'The farmer this payable account belongs to, for a farmer registered at a hub without an app login.';

-- ---------------------------------------------------------------------
-- 2. The account, created on demand and never by a client
-- ---------------------------------------------------------------------
create or replace function public._farmer_account(_farmer_id uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _id   uuid;
  _name text;
  _user uuid;
begin
  select id into _id from public.money_accounts
   where account_type = 'farmer_payable' and farmer_id = _farmer_id;
  if found then
    return _id;
  end if;

  select full_name, user_id into _name, _user from public.farmers where id = _farmer_id;
  if not found then
    raise exception 'Farmer not found';
  end if;

  insert into public.money_accounts (account_type, name, farmer_id, owner_id)
  values ('farmer_payable', format('Farmer payable — %s', _name), _farmer_id,
          -- link the login if the farmer has one, so they can see their own balance
          case when _user is null then null
               when exists (select 1 from public.profiles p where p.id = _user) then _user
          end)
  -- Two unique indexes cover this insert: one on (account_type, owner_id) for
  -- owner-held accounts, one on farmer_id. A farmer with no login only collides
  -- on the second, so an ON CONFLICT (farmer_id) target alone is not enough —
  -- Postgres picks whichever constraint the row actually violates.
  on conflict do nothing
  returning id into _id;

  if _id is null then
    select id into _id from public.money_accounts
     where account_type = 'farmer_payable' and farmer_id = _farmer_id;
  end if;
  if _id is null then
    raise exception 'Could not open a payable account for this farmer';
  end if;
  return _id;
end;
$$;

revoke execute on function public._farmer_account(uuid) from public, anon;

-- Every consignment delivery gets its farmer an account, in the same
-- transaction that records the delivery.
create or replace function public.farmer_delivery_payee()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.arrangement = 'consignment' and new.farmer_id is not null then
    perform public._farmer_account(new.farmer_id);
  end if;
  return new;
end;
$$;

drop trigger if exists farmer_delivery_payee on public.stock_lots;
create trigger farmer_delivery_payee after insert on public.stock_lots
  for each row execute function public.farmer_delivery_payee();

-- Existing consignment lots get their account now, so the payable exists before
-- anything needs to pay it.
insert into public.money_accounts (account_type, name, farmer_id)
select 'farmer_payable', format('Farmer payable — %s', f.full_name), f.id
from public.farmers f
where exists (select 1 from public.stock_lots l
              where l.farmer_id = f.id and l.arrangement = 'consignment')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3. What is still standing behind the payable
-- ---------------------------------------------------------------------
-- What the platform would owe if every outstanding consignment were bought out
-- today, using the farmer price each lot was agreed at. A lot with no agreed
-- price is counted in grams and reported as unpriced, not valued at zero —
-- valuing it at zero would quietly understate the debt.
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
           l.farmer_price_per_kg_ugx as ppk
    from public.stock_lots l
    left join public.lot_movements m
      on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
    where l.arrangement = 'consignment'
      -- a hub manager sees their own hub's farmers, an admin sees all
      and (public.is_admin() or public.is_hub_manager_of(l.hub_id))
    group by l.farmer_id, l.hub_id, l.id, l.farmer_price_per_kg_ugx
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
-- 4. A farmer can see their own deliveries and what they are owed
-- ---------------------------------------------------------------------
-- The screen a hub manager uses is not the one a farmer needs: this is one
-- farmer's history, and it works whether or not they have an app login.
create or replace function public.get_my_farmer_deliveries()
returns table (
  lot_code      text,
  commodity     text,
  hub           text,
  quality_grade text,
  accepted_grams bigint,
  held_grams    bigint,
  price_per_kg  bigint,
  received_at   timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _farmer uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  -- A farmer record linked to this login, or one registered with this phone.
  -- Both are how a farmer ends up in the system in practice.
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
         l.farmer_price_per_kg_ugx,
         l.received_at
  from public.stock_lots l
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  left join public.lot_movements m
    on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
  where l.farmer_id = _farmer and l.arrangement = 'consignment'
  group by l.id, c.name, h.name
  order by l.received_at desc;
end;
$$;

revoke execute on function public.get_my_farmer_deliveries() from public, anon;
grant  execute on function public.get_my_farmer_deliveries() to authenticated;

-- A farmer may read their own payable account; nobody else may see it except
-- admins and auditors.
drop policy if exists money_accounts_select on public.money_accounts;
create policy money_accounts_select on public.money_accounts for select to authenticated
  using (
    owner_id = auth.uid()
    or public.can_read_all()
    or (farmer_id is not null and exists (
      select 1 from public.farmers f
      where f.id = farmer_id and f.user_id = auth.uid()))
  );
