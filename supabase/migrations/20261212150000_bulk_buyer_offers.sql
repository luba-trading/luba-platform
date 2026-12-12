-- Bulk buyer purchase offers (proposal §3: "Bulk Buyer")
-- =======================================================
-- A bulk buyer can submit a purchase offer for a commodity (quantity + offered
-- price). Admins review and accept/reject/counter-note the offer. The buyer sees
-- status. No money or stock moves automatically — acceptance is a commercial
-- decision recorded here; fulfilment/settlement is handled by operations.
--
-- The bulk buyer role has no access to investor personal data or pricing controls.

create type public.bulk_offer_status as enum (
  'pending',      -- submitted by buyer
  'under_review', -- being reviewed by admin
  'accepted',     -- accepted in principle (ops to fulfil/settle)
  'rejected',     -- declined
  'cancelled'     -- withdrawn by buyer
);

create table public.bulk_purchase_offers (
  id                        uuid primary key default gen_random_uuid(),
  buyer_id                  uuid not null references public.profiles (id) on delete restrict,
  client_request_id         uuid not null,
  commodity_id              uuid not null references public.commodities (id) on delete restrict,
  hub_id                    uuid references public.hubs (id) on delete restrict,
  quantity_grams            bigint not null check (quantity_grams > 0),
  offered_price_per_kg_ugx  bigint not null check (offered_price_per_kg_ugx > 0),
  notes                     text,
  status                    public.bulk_offer_status not null default 'pending',
  admin_note                text,
  decided_by                uuid references public.profiles (id) on delete restrict,
  decided_at                timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint bulk_purchase_offers_client_uq unique (buyer_id, client_request_id),
  constraint bulk_purchase_offers_decision check (
    (status in ('accepted', 'rejected')) = (decided_by is not null and decided_at is not null)
  ),
  constraint bulk_purchase_offers_cancel_check check (
    status <> 'cancelled' or decided_at is not null
  )
);

create index bulk_purchase_offers_buyer_idx on public.bulk_purchase_offers (buyer_id, created_at desc);
create index bulk_purchase_offers_status_idx on public.bulk_purchase_offers (status, created_at desc);

alter table public.bulk_purchase_offers enable row level security;

-- Buyer sees their own offers; admins/auditors see all.
create policy bulk_purchase_offers_select on public.bulk_purchase_offers
  for select to authenticated
  using (buyer_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.bulk_purchase_offers from anon, authenticated;
revoke all on public.bulk_purchase_offers from anon;
grant select on public.bulk_purchase_offers to authenticated;

-- Append-style status history is preserved via audit + updated_at; no deletes.
create trigger bulk_purchase_offers_no_delete before delete on public.bulk_purchase_offers
  for each row execute function public.forbid_mutation();
create trigger bulk_purchase_offers_no_truncate before truncate on public.bulk_purchase_offers
  for each statement execute function public.forbid_mutation();
create trigger audit_bulk_purchase_offers after insert or update on public.bulk_purchase_offers
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------

create or replace function public.submit_bulk_offer(
  _client_request_id        uuid,
  _commodity_id             uuid,
  _hub_id                   uuid,
  _quantity_grams           bigint,
  _offered_price_per_kg_ugx bigint,
  _notes                    text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _id uuid;
  _notes text := nullif(trim(coalesce(_notes, '')), '');
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.has_role('bulk_buyer') then
    raise exception 'Only bulk buyers can submit offers' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  select id into _id from public.bulk_purchase_offers
   where buyer_id = _me and client_request_id = _client_request_id;
  if found then
    return _id; -- idempotent retry
  end if;

  if not exists (select 1 from public.commodities c where c.id = _commodity_id and c.is_active) then
    raise exception 'Choose an active commodity';
  end if;
  if _hub_id is not null and not exists (select 1 from public.hubs h where h.id = _hub_id and h.is_active) then
    raise exception 'Choose an active hub';
  end if;
  if _quantity_grams is null or _quantity_grams <= 0 then
    raise exception 'Enter a quantity greater than zero';
  end if;
  if _offered_price_per_kg_ugx is null or _offered_price_per_kg_ugx <= 0 then
    raise exception 'Enter an offer price per kg';
  end if;

  insert into public.bulk_purchase_offers (
    buyer_id, client_request_id, commodity_id, hub_id,
    quantity_grams, offered_price_per_kg_ugx, notes
  ) values (
    _me, _client_request_id, _commodity_id, _hub_id,
    _quantity_grams, _offered_price_per_kg_ugx, _notes
  ) returning id into _id;

  return _id;
end;
$$;

create or replace function public.cancel_bulk_offer(_offer_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o  public.bulk_purchase_offers;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _o.buyer_id <> _me then
    raise exception 'You can only cancel your own offers' using errcode = 'insufficient_privilege';
  end if;
  if _o.status not in ('pending', 'under_review') then
    raise exception 'Only pending or under-review offers can be cancelled';
  end if;

  update public.bulk_purchase_offers
     set status = 'cancelled', decided_at = now(), updated_at = now(),
         admin_note = coalesce(admin_note, 'Cancelled by buyer')
   where id = _o.id;
end;
$$;

-- Admin review actions.
create or replace function public.review_bulk_offer(
  _offer_id uuid,
  _status   public.bulk_offer_status,
  _note     text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o  public.bulk_purchase_offers;
  _note text := nullif(trim(coalesce(_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review bulk offers' using errcode = 'insufficient_privilege';
  end if;
  if _status not in ('under_review', 'accepted', 'rejected') then
    raise exception 'Invalid review status';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _o.status in ('accepted', 'rejected', 'cancelled') then
    raise exception 'This offer has already been decided';
  end if;
  if _status in ('accepted', 'rejected') and _note is null then
    raise exception 'Add a note explaining the decision';
  end if;

  update public.bulk_purchase_offers
     set status = _status,
         admin_note = coalesce(_note, admin_note),
         decided_by = case when _status in ('accepted','rejected') then _me else decided_by end,
         decided_at = case when _status in ('accepted','rejected') then now() else decided_at end,
         updated_at = now()
   where id = _o.id;
end;
$$;

-- Buyer listing (own offers, joined to commodity/hub names for display).
create or replace function public.get_my_bulk_offers()
returns table (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  status public.bulk_offer_status,
  commodity_id uuid,
  commodity_name text,
  hub_id uuid,
  hub_name text,
  quantity_grams bigint,
  offered_price_per_kg_ugx bigint,
  notes text,
  admin_note text
)
language plpgsql stable security definer set search_path = ''
as $$
declare _me uuid := auth.uid();
begin
  if _me is null or not public.has_role('bulk_buyer') then
    raise exception 'Only bulk buyers can view bulk offers' using errcode = 'insufficient_privilege';
  end if;
  return query
  select o.id, o.created_at, o.updated_at, o.status,
         o.commodity_id, c.name, o.hub_id, h.name,
         o.quantity_grams, o.offered_price_per_kg_ugx, o.notes, o.admin_note
    from public.bulk_purchase_offers o
    join public.commodities c on c.id = o.commodity_id
    left join public.hubs h on h.id = o.hub_id
   where o.buyer_id = _me
   order by o.created_at desc;
end;
$$;

-- Admin listing.
create or replace function public.admin_list_bulk_offers(_status public.bulk_offer_status default null)
returns table (
  id uuid,
  created_at timestamptz,
  updated_at timestamptz,
  status public.bulk_offer_status,
  buyer_id uuid,
  buyer_name text,
  buyer_email text,
  buyer_phone text,
  commodity_name text,
  hub_name text,
  quantity_grams bigint,
  offered_price_per_kg_ugx bigint,
  notes text,
  admin_note text,
  decided_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can view bulk offers' using errcode = 'insufficient_privilege';
  end if;
  return query
  select o.id, o.created_at, o.updated_at, o.status,
         o.buyer_id,
         coalesce(nullif(trim(p.full_name), ''), p.email, 'Buyer'),
         p.email, p.phone,
         c.name, h.name,
         o.quantity_grams, o.offered_price_per_kg_ugx, o.notes, o.admin_note,
         o.decided_at
    from public.bulk_purchase_offers o
    join public.profiles p on p.id = o.buyer_id
    join public.commodities c on c.id = o.commodity_id
    left join public.hubs h on h.id = o.hub_id
   where (_status is null or o.status = _status)
   order by (o.status in ('pending','under_review')) desc, o.created_at desc;
end;
$$;

revoke execute on function
  public.submit_bulk_offer(uuid, uuid, uuid, bigint, bigint, text),
  public.cancel_bulk_offer(uuid),
  public.review_bulk_offer(uuid, public.bulk_offer_status, text),
  public.get_my_bulk_offers(),
  public.admin_list_bulk_offers(public.bulk_offer_status)
from public, anon;

grant execute on function public.submit_bulk_offer(uuid, uuid, uuid, bigint, bigint, text) to authenticated;
grant execute on function public.cancel_bulk_offer(uuid) to authenticated;
grant execute on function public.review_bulk_offer(uuid, public.bulk_offer_status, text) to authenticated;
grant execute on function public.get_my_bulk_offers() to authenticated;
grant execute on function public.admin_list_bulk_offers(public.bulk_offer_status) to authenticated;
