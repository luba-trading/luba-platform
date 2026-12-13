-- Bulk offer negotiation thread/history (Workstream 3)
-- ====================================================
-- Stores negotiation messages/counters for a bulk offer so admins and
-- buyers can see the full history (not just the latest negotiated values).

create table if not exists public.bulk_offer_messages (
  id uuid primary key default gen_random_uuid(),
  offer_id uuid not null references public.bulk_purchase_offers(id) on delete restrict,
  actor_id uuid not null references auth.users(id),
  actor_role text not null check (actor_role in ('admin','buyer')),
  message_type text not null default 'message' check (message_type in ('message','counter','status','system')),
  body text,
  quantity_grams bigint check (quantity_grams is null or quantity_grams > 0),
  price_per_kg_ugx bigint check (price_per_kg_ugx is null or price_per_kg_ugx > 0),
  created_at timestamptz not null default now()
);

alter table public.bulk_offer_messages enable row level security;

drop policy if exists bulk_offer_messages_select on public.bulk_offer_messages;
create policy bulk_offer_messages_select on public.bulk_offer_messages
  for select to authenticated
  using (
    public.is_admin() or public.can_read_all()
    or exists (
      select 1 from public.bulk_purchase_offers o
      where o.id = offer_id and o.buyer_id = auth.uid()
    )
  );

drop policy if exists bulk_offer_messages_no_write on public.bulk_offer_messages;
create policy bulk_offer_messages_no_write on public.bulk_offer_messages
  for all to authenticated using (false) with check (false);

revoke all on public.bulk_offer_messages from anon, authenticated;
grant select on public.bulk_offer_messages to authenticated;

create index if not exists bulk_offer_messages_offer_idx on public.bulk_offer_messages(offer_id, created_at);

drop trigger if exists trg_audit_bulk_offer_messages on public.bulk_offer_messages;
create trigger trg_audit_bulk_offer_messages after insert or update or delete on public.bulk_offer_messages
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_bulk_offer_messages on public.bulk_offer_messages;
create trigger trg_no_delete_bulk_offer_messages before delete on public.bulk_offer_messages
  for each row execute function public.forbid_mutation();

create or replace function public.list_bulk_offer_messages(_offer_id uuid)
returns table (
  id uuid,
  offer_id uuid,
  actor_id uuid,
  actor_name text,
  actor_role text,
  message_type text,
  body text,
  quantity_grams bigint,
  price_per_kg_ugx bigint,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o public.bulk_purchase_offers;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id;
  if not found then raise exception 'Offer not found'; end if;
  if not (public.is_admin() or public.can_read_all() or _o.buyer_id = _me) then
    raise exception 'Not allowed to view this offer thread' using errcode = 'insufficient_privilege';
  end if;

  return query
  select m.id, m.offer_id, m.actor_id,
         coalesce(nullif(trim(p.full_name),''), p.email, 'User') as actor_name,
         m.actor_role, m.message_type, m.body, m.quantity_grams, m.price_per_kg_ugx, m.created_at
  from public.bulk_offer_messages m
  left join public.profiles p on p.id = m.actor_id
  where m.offer_id = _offer_id
  order by m.created_at asc, m.id asc;
end;
$$;

revoke all on function public.list_bulk_offer_messages(uuid) from public, anon, authenticated;
grant execute on function public.list_bulk_offer_messages(uuid) to authenticated;

create or replace function public.post_bulk_offer_message(
  _offer_id uuid,
  _body text default null,
  _quantity_kg numeric default null,
  _price_per_kg_ugx bigint default null
) returns public.bulk_offer_messages
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o public.bulk_purchase_offers;
  _is_admin boolean;
  _is_buyer boolean;
  _role text;
  _msg public.bulk_offer_messages;
  _grams bigint;
  _body text := nullif(trim(coalesce(_body,'')), '');
  _type text := 'message';
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;

  _is_admin := public.is_admin();
  _is_buyer := _o.buyer_id = _me;
  if not (_is_admin or _is_buyer) then
    raise exception 'Not allowed to post on this offer' using errcode = 'insufficient_privilege';
  end if;
  if _o.status in ('rejected','cancelled','fulfilled') then
    raise exception 'This offer is % and cannot be negotiated', _o.status;
  end if;

  _role := case when _is_admin then 'admin' else 'buyer' end;

  if _quantity_kg is not null or _price_per_kg_ugx is not null then
    if _quantity_kg is null or _quantity_kg <= 0 then raise exception 'Counter quantity must be greater than zero'; end if;
    if _price_per_kg_ugx is null or _price_per_kg_ugx <= 0 then raise exception 'Counter price must be greater than zero'; end if;
    _grams := round(_quantity_kg * 1000);
    _type := 'counter';
  end if;

  if _body is null and _type = 'message' then
    raise exception 'Message cannot be empty';
  end if;

  insert into public.bulk_offer_messages (offer_id, actor_id, actor_role, message_type, body, quantity_grams, price_per_kg_ugx)
  values (_offer_id, _me, _role, _type, _body, _grams, _price_per_kg_ugx)
  returning * into _msg;

  -- A buyer counter keeps the offer in negotiating state for admin attention.
  if _is_buyer and _type = 'counter' then
    update public.bulk_purchase_offers
       set status = case when status in ('pending','under_review','negotiating','accepted') then 'negotiating' else status end,
           updated_at = now()
     where id = _offer_id;
  end if;

  return _msg;
end;
$$;

revoke all on function public.post_bulk_offer_message(uuid,text,numeric,bigint) from public, anon, authenticated;
grant execute on function public.post_bulk_offer_message(uuid,text,numeric,bigint) to authenticated;

-- Log admin negotiation counters into the thread.
create or replace function public.negotiate_bulk_offer(
  _offer_id uuid,
  _negotiated_quantity_kg numeric,
  _negotiated_price_per_kg_ugx bigint,
  _note text default null
) returns public.bulk_purchase_offers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _offer public.bulk_purchase_offers;
  _row public.bulk_purchase_offers;
  _grams bigint := round(_negotiated_quantity_kg * 1000);
  _note_clean text := nullif(trim(coalesce(_note,'')),'');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can negotiate bulk offers' using errcode = 'insufficient_privilege';
  end if;
  select * into _offer from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _offer.status in ('rejected','cancelled','fulfilled') then
    raise exception 'This offer is % and cannot be negotiated', _offer.status;
  end if;
  if _grams is null or _grams <= 0 then raise exception 'Negotiated quantity must be greater than zero'; end if;
  if _negotiated_price_per_kg_ugx is null or _negotiated_price_per_kg_ugx <= 0 then raise exception 'Negotiated price must be greater than zero'; end if;

  update public.bulk_purchase_offers
     set status = 'negotiating',
         negotiated_quantity_grams = _grams,
         negotiated_price_per_kg_ugx = _negotiated_price_per_kg_ugx,
         negotiation_note = _note_clean,
         updated_at = now()
   where id = _offer_id
  returning * into _row;

  insert into public.bulk_offer_messages (offer_id, actor_id, actor_role, message_type, body, quantity_grams, price_per_kg_ugx)
  values (_offer_id, _me, 'admin', 'counter', _note_clean, _grams, _negotiated_price_per_kg_ugx);

  return _row;
end;
$$;

revoke all on function public.negotiate_bulk_offer(uuid,numeric,bigint,text) from public, anon, authenticated;
grant execute on function public.negotiate_bulk_offer(uuid,numeric,bigint,text) to authenticated;

-- Preserve review behavior and log status decisions in the thread.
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
  _note_clean text := nullif(trim(coalesce(_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review bulk offers' using errcode = 'insufficient_privilege';
  end if;
  if _status not in ('under_review', 'accepted', 'rejected') then
    raise exception 'Invalid review status';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _o.buyer_id = _me then
    raise exception 'You cannot review your own offer';
  end if;
  if _o.status in ('accepted', 'rejected', 'cancelled') then
    raise exception 'This offer has already been decided';
  end if;
  if _status in ('accepted', 'rejected') and _note_clean is null then
    raise exception 'Add a note explaining the decision';
  end if;

  update public.bulk_purchase_offers
     set status = _status,
         admin_note = coalesce(_note_clean, admin_note),
         decided_by = case when _status in ('accepted','rejected') then _me else decided_by end,
         decided_at = case when _status in ('accepted','rejected') then now() else decided_at end,
         updated_at = now()
   where id = _o.id;

  insert into public.bulk_offer_messages (offer_id, actor_id, actor_role, message_type, body)
  values (_o.id, _me, 'admin', 'status', coalesce(_note_clean, 'Status changed to ' || _status::text));
end;
$$;
