-- A bulk offer with negotiated terms needs the buyer's agreement before an admin can accept it.
-- Before this an admin could counter, accept and fulfil on their own, so the buyer was bound to
-- terms they had never agreed to. The buyer's own original offer still counts as their agreement.
--
-- New status `buyer_agreed`: set by the buyer on the current negotiated terms. A new counter puts the
-- offer back to `negotiating`, so an agreement never carries over to different terms.
alter type public.bulk_offer_status add value if not exists 'buyer_agreed';

create or replace function public.accept_bulk_offer_terms(_offer_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o  public.bulk_purchase_offers;
begin
  if _me is null or not public.has_role('bulk_buyer') then
    raise exception 'Only bulk buyers can accept terms' using errcode = 'insufficient_privilege';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id for update;
  if not found or _o.buyer_id <> _me then raise exception 'Offer not found'; end if;
  if _o.negotiated_price_per_kg_ugx is null then
    raise exception 'There are no negotiated terms to accept';
  end if;
  if _o.status::text not in ('negotiating', 'under_review') then
    raise exception 'This offer is % and its terms cannot be accepted now', _o.status;
  end if;

  update public.bulk_purchase_offers set status = 'buyer_agreed', updated_at = now() where id = _o.id;
  insert into public.bulk_offer_messages (offer_id, actor_id, actor_role, message_type, body)
  values (_o.id, _me, 'buyer', 'status', 'Buyer accepted the negotiated terms');
end;
$$;
revoke all on function public.accept_bulk_offer_terms(uuid) from public, anon, authenticated;
grant execute on function public.accept_bulk_offer_terms(uuid) to authenticated;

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
  if _status = 'accepted' and _o.negotiated_price_per_kg_ugx is not null and _o.status <> 'buyer_agreed' then
    raise exception 'The buyer must accept the negotiated terms before the offer can be accepted';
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

-- A counter from the buyer withdraws an earlier agreement, and a buyer may cancel until an admin accepts.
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
       set status = case when status in ('pending','under_review','negotiating','buyer_agreed','accepted') then 'negotiating' else status end,
           updated_at = now()
     where id = _offer_id;
  end if;

  return _msg;
end;
$$;
revoke all on function public.post_bulk_offer_message(uuid,text,numeric,bigint) from public, anon, authenticated;
grant execute on function public.post_bulk_offer_message(uuid,text,numeric,bigint) to authenticated;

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
  if _o.status::text not in ('pending', 'under_review', 'negotiating', 'buyer_agreed') then
    raise exception 'Only an offer that has not been accepted can be cancelled';
  end if;

  update public.bulk_purchase_offers
     set status = 'cancelled', decided_at = now(), updated_at = now(),
         admin_note = coalesce(admin_note, 'Cancelled by buyer')
   where id = _o.id;
end;
$$;
