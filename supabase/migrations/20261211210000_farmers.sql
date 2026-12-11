-- =====================================================================
-- Luba Commodity Trading Platform: Farmers registered by hub staff
--
-- Farmers do not sign in. A hub manager (or an admin) registers them at
-- the hub, and deliveries and consignments name them. Until now a farmer
-- had to be a full auth account with the 'farmer' role, which most
-- farmers cannot have (no email). So a farmer is now a row in
-- public.farmers instead of public.profiles.
--
--  * user_id is empty today. If farmers ever get their own login, it
--    links the record to that account, and the farmer's id does not change.
--  * Farmers already in the system (profiles with the 'farmer' role, or
--    named on a lot) are copied across with the SAME id, so existing lots
--    and stock ownership keep pointing at the right person.
--  * lot_movements.owner_id held an investor or a farmer, and a single
--    foreign key cannot cover both tables. The foreign key is replaced by
--    a trigger that checks the owner exists in the right table.
--  * Farmer records are never deleted (lots refer to them) and every
--    change is audited.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Table
-- ---------------------------------------------------------------------
create table public.farmers (
  id                 uuid primary key default gen_random_uuid(),
  client_request_id  uuid,                          -- idempotency: one per submit attempt
  full_name          text not null check (length(trim(full_name)) > 0),
  phone              text check (phone ~ '^2567[0-9]{8}$'),
  village            text,
  district           text,
  hub_id             uuid references public.hubs (id) on delete restrict,   -- hub that registered them
  user_id            uuid unique references public.profiles (id) on delete restrict,
  registered_by      uuid references public.profiles (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- A phone number identifies one farmer. Farmers without a phone are allowed.
create unique index farmers_phone_uq on public.farmers (phone) where phone is not null;
create unique index farmers_client_request_uq
  on public.farmers (registered_by, client_request_id) where client_request_id is not null;

create trigger farmers_touch before update on public.farmers
  for each row execute function public.touch_updated_at();
create trigger audit_farmers after insert or update on public.farmers
  for each row execute function public.audit_row_change();
create trigger farmers_no_delete before delete on public.farmers
  for each row execute function public.forbid_mutation();
create trigger farmers_no_truncate before truncate on public.farmers
  for each statement execute function public.forbid_mutation();

alter table public.farmers enable row level security;
create policy farmers_select on public.farmers for select to authenticated
  using (public.can_read_all() or public.is_hub_manager_of(hub_id));
revoke insert, update, delete, truncate on public.farmers from anon, authenticated;
revoke all on public.farmers from anon;

-- ---------------------------------------------------------------------
-- 2. Carry existing farmers across, keeping their ids
-- ---------------------------------------------------------------------
insert into public.farmers (id, full_name, phone, user_id, registered_by)
select p.id,
       coalesce(nullif(trim(p.full_name), ''), nullif(trim(p.email), ''), 'Farmer'),
       case when p.phone ~ '^2567[0-9]{8}$' then p.phone end,
       p.id,
       null
from public.profiles p
where p.id in (select user_id from public.user_roles where role = 'farmer')
   or p.id in (select farmer_id from public.stock_lots where farmer_id is not null)
   or p.id in (select owner_id from public.lot_movements where owner_kind = 'farmer')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 3. Point stock at farmers instead of profiles
--    Constraints are found by column rather than by name, so this does
--    not depend on how the database named them.
-- ---------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select k.conrelid::regclass as tbl, k.conname
    from pg_constraint k
    where k.contype = 'f'
      and k.confrelid = 'public.profiles'::regclass
      and (   (k.conrelid = 'public.stock_lots'::regclass
               and k.conkey = array[(select a.attnum from pg_attribute a
                                     where a.attrelid = 'public.stock_lots'::regclass and a.attname = 'farmer_id')])
           or (k.conrelid = 'public.lot_movements'::regclass
               and k.conkey = array[(select a.attnum from pg_attribute a
                                     where a.attrelid = 'public.lot_movements'::regclass and a.attname = 'owner_id')]))
  loop
    execute format('alter table %s drop constraint %I', c.tbl, c.conname);
  end loop;
end $$;

alter table public.stock_lots
  add constraint stock_lots_farmer_id_farmers_fkey
  foreign key (farmer_id) references public.farmers (id) on delete restrict;

-- owner_id is an investor (profiles) or a farmer (farmers); luba has none.
create or replace function public.lot_movement_check_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.owner_kind = 'investor'
     and not exists (select 1 from public.profiles where id = new.owner_id) then
    raise exception 'Unknown investor %', new.owner_id;
  elsif new.owner_kind = 'farmer'
     and not exists (select 1 from public.farmers where id = new.owner_id) then
    raise exception 'Unknown farmer %', new.owner_id;
  end if;
  return new;
end;
$$;

create trigger lot_movements_check_owner before insert on public.lot_movements
  for each row execute function public.lot_movement_check_owner();

revoke execute on function public.lot_movement_check_owner() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Register and correct farmers
-- ---------------------------------------------------------------------
create or replace function public.register_farmer(
  _client_request_id uuid,
  _hub_id            uuid,
  _full_name         text,
  _phone             text default null,
  _village           text default null,
  _district          text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _uid    uuid := auth.uid();
  _id     uuid;
  _name   text := trim(coalesce(_full_name, ''));
  _digits text;
  _msisdn text;
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'Only a manager of this hub or a platform admin can register farmers'
      using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  select id into _id from public.farmers
   where registered_by = _uid and client_request_id = _client_request_id;
  if found then
    return _id;   -- double tap / retry
  end if;

  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;
  if _name = '' then
    raise exception 'Enter the farmer''s name';
  end if;

  if nullif(trim(coalesce(_phone, '')), '') is not null then
    _digits := regexp_replace(_phone, '[^0-9]', '', 'g');
    _msisdn := case
      when _digits ~ '^07[0-9]{8}$'   then '256' || substr(_digits, 2)
      when _digits ~ '^2567[0-9]{8}$' then _digits
    end;
    if _msisdn is null then
      raise exception 'Enter a Ugandan mobile number, for example 0772 123456';
    end if;
  end if;

  insert into public.farmers (client_request_id, full_name, phone, village, district, hub_id, registered_by)
  values (_client_request_id, _name, _msisdn, nullif(trim(_village), ''), nullif(trim(_district), ''),
          _hub_id, _uid)
  returning id into _id;
  return _id;
exception
  when unique_violation then
    -- a concurrent submit with the same request id won the race ...
    select id into _id from public.farmers
     where registered_by = _uid and client_request_id = _client_request_id;
    if _id is not null then return _id; end if;
    -- ... otherwise the phone number belongs to someone already registered
    raise exception 'A farmer with this phone number is already registered';
end;
$$;

-- Fix a typo in a farmer's details. The registering hub's manager or an
-- admin may do it; only an admin may change the phone number, because it
-- will become a payout destination once farmer settlement exists.
create or replace function public.update_farmer(
  _farmer_id uuid,
  _full_name text,
  _phone     text default null,
  _village   text default null,
  _district  text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _f      public.farmers;
  _name   text := trim(coalesce(_full_name, ''));
  _digits text;
  _msisdn text;
begin
  select * into _f from public.farmers where id = _farmer_id for update;
  if not found then raise exception 'Farmer not found'; end if;
  if not (public.is_admin() or (_f.hub_id is not null and public.is_hub_manager_of(_f.hub_id))) then
    raise exception 'Only a manager of the registering hub or a platform admin can edit this farmer'
      using errcode = 'insufficient_privilege';
  end if;
  if _name = '' then
    raise exception 'Enter the farmer''s name';
  end if;

  if nullif(trim(coalesce(_phone, '')), '') is not null then
    _digits := regexp_replace(_phone, '[^0-9]', '', 'g');
    _msisdn := case
      when _digits ~ '^07[0-9]{8}$'   then '256' || substr(_digits, 2)
      when _digits ~ '^2567[0-9]{8}$' then _digits
    end;
    if _msisdn is null then
      raise exception 'Enter a Ugandan mobile number, for example 0772 123456';
    end if;
  end if;

  if _msisdn is distinct from _f.phone and not public.is_admin() then
    raise exception 'Only a platform admin can change a farmer''s phone number'
      using errcode = 'insufficient_privilege';
  end if;

  update public.farmers
     set full_name = _name, phone = _msisdn,
         village = nullif(trim(_village), ''), district = nullif(trim(_district), '')
   where id = _farmer_id;
exception
  when unique_violation then
    raise exception 'A farmer with this phone number is already registered';
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Functions that used the old profile-based farmers
-- ---------------------------------------------------------------------
-- Receiving a delivery now checks the farmers table (body otherwise unchanged).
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

-- Farmers to pick from when receiving a delivery. The return type gains
-- village and district so two farmers with the same name can be told apart.
drop function public.list_farmers();

create or replace function public.list_farmers()
returns table (id uuid, full_name text, phone text, village text, district text)
language sql stable security definer set search_path = ''
as $$
  select f.id, f.full_name, f.phone, f.village, f.district
  from public.farmers f
  where public.can_read_all() or public.has_role('hub_manager')
  order by f.full_name;
$$;

-- Lot lists now read farmer names from public.farmers (otherwise unchanged).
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
  left join public.farmers f on f.id = l.farmer_id
  left join public.profiles r on r.id = l.received_by
  where l.hub_id = _hub_id
    and (public.can_read_all() or public.is_hub_manager_of(_hub_id))
  order by l.received_at desc, l.lot_number desc
  limit least(greatest(coalesce(_limit, 30), 1), 200);
$$;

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
  left join public.farmers f on f.id = l.farmer_id
  left join public.profiles r on r.id = l.received_by
  where public.can_read_all()
  order by l.received_at;
$$;

-- ---------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.register_farmer(uuid, uuid, text, text, text, text),
  public.update_farmer(uuid, text, text, text, text),
  public.list_farmers()
from public, anon;

grant execute on function
  public.register_farmer(uuid, uuid, text, text, text, text),
  public.update_farmer(uuid, text, text, text, text),
  public.list_farmers()
to authenticated;
