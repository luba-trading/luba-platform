-- =====================================================================
-- Luba Commodity Trading Platform — 0010 Physical collection
--
-- Business decisions 10.1: request -> reservation -> approval ->
-- identity check -> weighing -> release.
--
--  * request_collection: the investor's available stock at the hub is
--    moved to 'reserved' (oldest lots first), so it cannot be sold or
--    collected twice. The investor gets a 6-digit collection code.
--  * review_collection: an admin approves or rejects (rejection returns
--    the stock to available).
--  * release_collection: only a manager of that hub, after the person
--    collecting gives the code; five wrong codes lock the request for an
--    admin to look at. The reserved grams leave the hub.
--  * cancel_collection: the investor (before release) or an admin
--    (e.g. no-show) cancels; stock returns to available.
--
-- ASSUMPTIONS, pending client confirmation: no collection or handling
-- fee yet (decision 12.x); the whole reserved quantity is released at
-- once (no partial pickups); hub managers do not see the code.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Holdings now show what is free to sell or collect
-- ---------------------------------------------------------------------
create or replace view public.holding_balances
with (security_invoker = true) as
select owner_id as investor_id, commodity_id, hub_id, sum(grams)::bigint as grams,
       (sum(grams) filter (where state = 'available'))::bigint as available_grams
from public.lot_balances
where owner_kind = 'investor'
group by owner_id, commodity_id, hub_id;

-- ---------------------------------------------------------------------
-- 2. Requests
-- ---------------------------------------------------------------------
create type public.collection_status as enum (
  'requested', 'approved', 'collected', 'rejected', 'cancelled', 'locked'
);

create table public.collection_requests (
  id                  uuid primary key,
  investor_id         uuid not null references public.profiles (id) on delete restrict,
  client_request_id   uuid not null,
  hub_id              uuid not null references public.hubs (id),
  commodity_id        uuid not null references public.commodities (id),
  grams               bigint not null check (grams > 0),
  collector_name      text not null,          -- who will come (the investor or their agent)
  collector_phone     text,
  preferred_date      date,
  collection_code     text not null check (collection_code ~ '^[0-9]{6}$'),
  failed_code_attempts int not null default 0,
  status              public.collection_status not null default 'requested',
  reviewed_by         uuid references public.profiles (id),
  reviewed_at         timestamptz,
  released_by         uuid references public.profiles (id),
  released_at         timestamptz,
  closed_by           uuid references public.profiles (id),   -- rejected / cancelled by
  closed_at           timestamptz,
  note                text,
  created_at          timestamptz not null default now(),
  constraint collection_client_request_uq unique (investor_id, client_request_id)
);
create index collection_requests_investor_idx on public.collection_requests (investor_id, created_at desc);
create index collection_requests_open_idx on public.collection_requests (hub_id, status)
  where status in ('requested', 'approved', 'locked');

create trigger audit_collection_requests after insert or update on public.collection_requests
  for each row execute function public.audit_row_change();
create trigger collection_requests_no_delete before delete on public.collection_requests
  for each row execute function public.forbid_mutation();
create trigger collection_requests_no_truncate before truncate on public.collection_requests
  for each statement execute function public.forbid_mutation();

alter table public.collection_requests enable row level security;
-- Investors see their own (with the code); admins/auditors see all.
-- Hub managers use list_hub_collections, which leaves the code out.
create policy collection_requests_select on public.collection_requests for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
revoke insert, update, delete, truncate on public.collection_requests from anon, authenticated;
revoke all on public.collection_requests from anon;

-- ---------------------------------------------------------------------
-- 3. Internal: move an investor's grams between states, oldest lot first
-- ---------------------------------------------------------------------
create or replace function public._reserve_for_collection(_c public.collection_requests)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  _left bigint := _c.grams;
  _take bigint;
  r     record;
begin
  for r in
    select m.lot_id, sum(m.grams)::bigint as grams
    from public.lot_movements m
    join public.stock_lots l on l.id = m.lot_id
    where m.hub_id = _c.hub_id and m.commodity_id = _c.commodity_id
      and m.owner_kind = 'investor' and m.owner_id = _c.investor_id and m.state = 'available'
    group by m.lot_id, l.received_at, l.lot_number
    having sum(m.grams) > 0
    order by l.received_at, l.lot_number
  loop
    exit when _left = 0;
    _take := least(_left, r.grams);
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, created_by)
    values
      (r.lot_id, _c.id, 'investor', _c.investor_id, 'available', -_take, 'reservation', _c.id::text, auth.uid()),
      (r.lot_id, _c.id, 'investor', _c.investor_id, 'reserved',   _take, 'reservation', _c.id::text, auth.uid());
    _left := _left - _take;
  end loop;
  return _left;
end;
$$;

-- Grams per lot reserved by this request (what is still reserved for it).
create or replace function public._collection_reserved_lots(_c public.collection_requests)
returns table (lot_id uuid, grams bigint)
language sql stable security definer set search_path = ''
as $$
  select m.lot_id, sum(m.grams)::bigint
  from public.lot_movements m
  where m.reference = _c.id::text and m.owner_kind = 'investor' and m.owner_id = _c.investor_id
    and m.state = 'reserved'
  group by m.lot_id
  having sum(m.grams) > 0;
$$;

-- Put reserved grams back to available (rejection / cancellation).
create or replace function public._unreserve_collection(_c public.collection_requests, _note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _group uuid := gen_random_uuid();
  r record;
begin
  for r in select * from public._collection_reserved_lots(_c) loop
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (r.lot_id, _group, 'investor', _c.investor_id, 'reserved',  -r.grams, 'reservation', _c.id::text, _note, auth.uid()),
      (r.lot_id, _group, 'investor', _c.investor_id, 'available',  r.grams, 'reservation', _c.id::text, _note, auth.uid());
  end loop;
end;
$$;

revoke execute on function
  public._reserve_for_collection(public.collection_requests),
  public._collection_reserved_lots(public.collection_requests),
  public._unreserve_collection(public.collection_requests, text)
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Investor: request and cancel
-- ---------------------------------------------------------------------
create or replace function public.request_collection(
  _client_request_id uuid,
  _hub_id            uuid,
  _commodity_id      uuid,
  _grams             bigint,
  _collector_name    text,
  _collector_phone   text default null,
  _preferred_date    date default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _uid uuid := auth.uid();
  _c   public.collection_requests;
  _id  uuid;
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  select id into _id from public.collection_requests
   where investor_id = _uid and client_request_id = _client_request_id;
  if found then
    return _id;   -- double tap / retry
  end if;

  if not exists (select 1 from public.profiles where id = _uid and is_active and kyc_status = 'approved') then
    raise exception 'Your account must be KYC-approved before collecting produce';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter how much you want to collect';
  end if;
  if coalesce(trim(_collector_name), '') = '' then
    raise exception 'Enter the name of the person who will collect';
  end if;
  if _preferred_date is not null and _preferred_date < (now() at time zone 'Africa/Kampala')::date then
    raise exception 'The collection date cannot be in the past';
  end if;

  perform public._lock_stock(_hub_id, _commodity_id);

  if public._holding_grams(_uid, _hub_id, _commodity_id) < _grams then
    raise exception 'You do not hold that much available at this hub';
  end if;

  insert into public.collection_requests (
    id, investor_id, client_request_id, hub_id, commodity_id, grams,
    collector_name, collector_phone, preferred_date, collection_code)
  values (
    gen_random_uuid(), _uid, _client_request_id, _hub_id, _commodity_id, _grams,
    trim(_collector_name), nullif(trim(_collector_phone), ''), _preferred_date,
    -- gen_random_uuid() draws from a cryptographically strong source; random() does not
    lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint) % 1000000)::text, 6, '0'))
  returning * into _c;

  if public._reserve_for_collection(_c) > 0 then
    raise exception 'You do not hold that much available at this hub';
  end if;

  return _c.id;
exception
  when unique_violation then
    select id into _id from public.collection_requests
     where investor_id = _uid and client_request_id = _client_request_id;
    if _id is null then raise; end if;
    return _id;
end;
$$;

create or replace function public.cancel_collection(_request_id uuid, _note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _c   public.collection_requests;
  _uid uuid := auth.uid();
  _admin boolean := public.is_admin();
begin
  select * into _c from public.collection_requests where id = _request_id for update;
  if not found or (_c.investor_id is distinct from _uid and not _admin) then
    raise exception 'Collection not found';
  end if;
  if _c.status = 'cancelled' then return; end if;
  if _c.status not in ('requested', 'approved', 'locked') then
    raise exception 'This collection is already %', _c.status;
  end if;
  if _c.investor_id <> _uid and coalesce(trim(_note), '') = '' then
    raise exception 'Give a reason for cancelling, so the investor knows why';
  end if;

  perform public._lock_stock(_c.hub_id, _c.commodity_id);
  perform public._unreserve_collection(_c, coalesce(nullif(trim(_note), ''), 'Collection cancelled'));

  update public.collection_requests
     set status = 'cancelled', closed_by = _uid, closed_at = now(), note = nullif(trim(_note), '')
   where id = _c.id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Admin: approve or reject
-- ---------------------------------------------------------------------
create or replace function public.review_collection(_request_id uuid, _approve boolean, _note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _c   public.collection_requests;
  _uid uuid := auth.uid();
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review collections' using errcode = 'insufficient_privilege';
  end if;
  select * into _c from public.collection_requests where id = _request_id for update;
  if not found then raise exception 'Collection not found'; end if;
  if _c.investor_id = _uid then
    raise exception 'You cannot review your own collection' using errcode = 'insufficient_privilege';
  end if;
  if _c.status <> 'requested' then
    raise exception 'This collection was already %', _c.status;
  end if;
  if _approve is null then
    raise exception 'Choose approve or reject';
  end if;

  if _approve then
    update public.collection_requests
       set status = 'approved', reviewed_by = _uid, reviewed_at = now(), note = nullif(trim(_note), '')
     where id = _c.id;
  else
    if coalesce(trim(_note), '') = '' then
      raise exception 'Give a reason for rejecting, so the investor knows why';
    end if;
    perform public._lock_stock(_c.hub_id, _c.commodity_id);
    perform public._unreserve_collection(_c, 'Collection not approved: ' || trim(_note));
    update public.collection_requests
       set status = 'rejected', reviewed_by = _uid, reviewed_at = now(),
           closed_by = _uid, closed_at = now(), note = trim(_note)
     where id = _c.id;
  end if;
end;
$$;

-- Unlock a request after too many wrong codes (admin checked it out).
create or replace function public.unlock_collection(_request_id uuid, _note text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can unlock collections' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_note), '') = '' then
    raise exception 'Record why it is safe to unlock';
  end if;
  update public.collection_requests
     set status = 'approved', failed_code_attempts = 0, note = trim(_note)
   where id = _request_id and status = 'locked';
  if not found then raise exception 'This collection is not locked'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Hub manager: release against the code
--    Returns 'released', 'wrong_code' or 'locked'. A wrong code is a
--    result rather than an error, so the attempt count is kept.
-- ---------------------------------------------------------------------
create or replace function public.release_collection(_request_id uuid, _code text, _note text default null)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  _c     public.collection_requests;
  _uid   uuid := auth.uid();
  _group uuid := gen_random_uuid();
  r      record;
  _max_attempts constant int := 5;
begin
  select * into _c from public.collection_requests where id = _request_id for update;
  if not found or not public.is_hub_manager_of(_c.hub_id) then
    raise exception 'Only a manager of this hub can release this collection' using errcode = 'insufficient_privilege';
  end if;
  if _c.investor_id = _uid then
    raise exception 'You cannot release your own collection' using errcode = 'insufficient_privilege';
  end if;
  if _c.status = 'collected' then
    return 'released';   -- retry after success
  end if;
  if _c.status = 'locked' then
    return 'locked';
  end if;
  if _c.status <> 'approved' then
    raise exception 'This collection is %, not approved for release', _c.status;
  end if;

  if coalesce(trim(_code), '') <> _c.collection_code then
    update public.collection_requests
       set failed_code_attempts = failed_code_attempts + 1,
           status = case when failed_code_attempts + 1 >= _max_attempts then 'locked' else status end
     where id = _c.id;
    return case when _c.failed_code_attempts + 1 >= _max_attempts then 'locked' else 'wrong_code' end;
  end if;

  perform public._lock_stock(_c.hub_id, _c.commodity_id);

  for r in select * from public._collection_reserved_lots(_c) loop
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (r.lot_id, _group, 'investor', _c.investor_id, 'reserved', -r.grams, 'collection', _c.id::text,
       nullif(trim(_note), ''), _uid);
  end loop;

  update public.collection_requests
     set status = 'collected', released_by = _uid, released_at = now(),
         note = coalesce(nullif(trim(_note), ''), note)
   where id = _c.id;
  return 'released';
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Read helpers
-- ---------------------------------------------------------------------
-- Approved and locked collections at a hub, without the code.
create or replace function public.list_hub_collections(_hub_id uuid)
returns table (
  id uuid, commodity_id uuid, grams bigint, investor_name text,
  collector_name text, collector_phone text, preferred_date date,
  status public.collection_status, lot_codes text, created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.commodity_id, c.grams, p.full_name, c.collector_name, c.collector_phone,
         c.preferred_date, c.status,
         (select string_agg(l.lot_code || ' (' || trim_scale(x.grams / 1000.0) || ' kg)', ', ' order by l.received_at)
            from public._collection_reserved_lots(c) x join public.stock_lots l on l.id = x.lot_id),
         c.created_at
  from public.collection_requests c
  left join public.profiles p on p.id = c.investor_id
  where c.hub_id = _hub_id and c.status in ('approved', 'locked')
    and (public.is_hub_manager_of(_hub_id) or public.can_read_all())
  order by c.preferred_date nulls last, c.created_at;
$$;

-- ---------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.request_collection(uuid, uuid, uuid, bigint, text, text, date),
  public.cancel_collection(uuid, text),
  public.review_collection(uuid, boolean, text),
  public.unlock_collection(uuid, text),
  public.release_collection(uuid, text, text),
  public.list_hub_collections(uuid)
from public, anon;
grant execute on function
  public.request_collection(uuid, uuid, uuid, bigint, text, text, date),
  public.cancel_collection(uuid, text),
  public.review_collection(uuid, boolean, text),
  public.unlock_collection(uuid, text),
  public.release_collection(uuid, text, text),
  public.list_hub_collections(uuid)
to authenticated;
