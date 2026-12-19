-- A person can see, and so cancel, the stock-loss requests they made
-- =====================================================================
-- A hub manager asks for a stock loss (`request_stock_loss()`), an admin other than the
-- requester decides it (`review_stock_loss()`), and the requester can withdraw it while it
-- is pending (`cancel_stock_loss_request()`). The third step had no way to be reached, and
-- neither did the outcome of the second:
--
--   * `list_stock_loss_requests()` is for admins and auditors only, so a hub manager could
--     not see their own requests at all. A request for a loss that an admin rejected, with
--     the reason, was never shown to the person who made it, and a request made by mistake
--     could not be found to be withdrawn.
--
-- This adds the missing read: a person's own requests, and only theirs. It returns the
-- decision note and who decided, because the requester needs the reason a request was
-- rejected. Nothing about anyone else's request is reachable through it: the filter is the
-- caller's own id, taken from the session, not from an argument.
--
-- `cancel_stock_loss_request()` is unchanged: it already refuses anyone but the requester
-- and anything that is not pending.

create or replace function public.list_my_stock_loss_requests()
returns table (
  id uuid, hub_id uuid, status text, lot_code text, hub_name text, commodity_name text,
  owner_kind public.stock_owner_kind, state public.stock_state, grams bigint, reason text,
  requested_at timestamptz, decided_by_name text, decided_at timestamptz, decision_note text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  return query
  select r.id, r.hub_id, r.status, l.lot_code, h.name, c.name, r.owner_kind, r.state, r.grams, r.reason,
         r.requested_at, coalesce(nullif(trim(dp.full_name), ''), dp.email), r.decided_at, r.decision_note
    from public.stock_loss_requests r
    join public.stock_lots l on l.id = r.lot_id
    join public.hubs h on h.id = r.hub_id
    join public.commodities c on c.id = l.commodity_id
    left join public.profiles dp on dp.id = r.decided_by
   where r.requested_by = auth.uid()
   order by (r.status = 'pending') desc, r.requested_at desc
   limit 50;
end;
$$;
revoke all on function public.list_my_stock_loss_requests() from public, anon, authenticated;
grant execute on function public.list_my_stock_loss_requests() to authenticated;

comment on function public.list_my_stock_loss_requests() is
  'The caller''s own stock-loss requests, pending first, with the decision and its reason. '
  'Admins and auditors see everyone''s through list_stock_loss_requests().';
