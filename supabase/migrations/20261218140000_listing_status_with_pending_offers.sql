-- A listing with another offer still waiting is no longer put back on the market.
--
-- A listing can have several pending offers (make_listing_offer allows a second
-- one while the first is waiting). withdraw_listing_offer and reject_listing_offer
-- set the listing back to `active` whenever it was `offer_pending`, even if a
-- different offer on it was still pending. The listing then read "On the market"
-- while the seller had an offer to answer, and the screen and the hub-closure
-- count were wrong until that offer was answered or the listing ended.
--
-- Both functions now set the listing back to `active` only when no pending offer
-- is left on it. They lock the listing before the offer (the order cancel_listing
-- and make_listing_offer use), so a new offer arriving at the same moment cannot
-- be missed.
--
-- Listings already in the wrong state are corrected once, below.

-- ---------------------------------------------------------------------
-- 1. One place that decides when a listing goes back on the market
-- ---------------------------------------------------------------------
create or replace function public._relist_if_no_pending_offer(_listing_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.marketplace_listings l
     set status = 'active'
   where l.id = _listing_id
     and l.status = 'offer_pending'
     and not exists (
       select 1 from public.listing_offers o
        where o.listing_id = l.id and o.status = 'pending');
end;
$$;

revoke execute on function public._relist_if_no_pending_offer(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Withdraw and decline
-- ---------------------------------------------------------------------
create or replace function public.withdraw_listing_offer(_offer_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me  uuid := auth.uid();
  _lid uuid;
  _o   public.listing_offers;
begin
  select listing_id into _lid from public.listing_offers where id = _offer_id and buyer_id = _me;
  if _lid is null then
    raise exception 'Offer not found';
  end if;
  perform 1 from public.marketplace_listings where id = _lid for update;

  select * into _o from public.listing_offers where id = _offer_id for update;
  if not found or _o.buyer_id <> _me then
    raise exception 'Offer not found';
  end if;
  if _o.status <> 'pending' then
    raise exception 'That offer is %', _o.status;
  end if;
  update public.listing_offers set status = 'withdrawn', decided_at = now() where id = _offer_id;
  -- Back on the market only if nobody else's offer is waiting on it.
  perform public._relist_if_no_pending_offer(_o.listing_id);
end;
$$;

create or replace function public.reject_listing_offer(_offer_id uuid, _reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me  uuid := auth.uid();
  _lid uuid;
  _o   public.listing_offers;
begin
  select listing_id into _lid from public.listing_offers where id = _offer_id and seller_id = _me;
  if _lid is null then
    raise exception 'Offer not found';
  end if;
  perform 1 from public.marketplace_listings where id = _lid for update;

  select * into _o from public.listing_offers where id = _offer_id for update;
  if not found or _o.seller_id <> _me then
    raise exception 'Offer not found';
  end if;
  if _o.status <> 'pending' then
    raise exception 'That offer is %', _o.status;
  end if;
  update public.listing_offers set status = 'rejected', decided_at = now() where id = _offer_id;
  perform public._relist_if_no_pending_offer(_o.listing_id);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Listings already in the wrong state
-- ---------------------------------------------------------------------
-- An `active` listing that still has a pending offer is really `offer_pending`.
-- make_listing_offer sets that status on every new offer, so this can only come
-- from the old withdraw/decline. Returns how many it corrected; a second run does
-- nothing.
create or replace function public._repair_listing_status_with_pending_offers()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _n integer;
begin
  update public.marketplace_listings l
     set status = 'offer_pending'
   where l.status = 'active'
     and exists (
       select 1 from public.listing_offers o
        where o.listing_id = l.id and o.status = 'pending');
  get diagnostics _n = row_count;
  return _n;
end;
$$;

revoke execute on function public._repair_listing_status_with_pending_offers() from public, anon, authenticated;

select public._repair_listing_status_with_pending_offers();
