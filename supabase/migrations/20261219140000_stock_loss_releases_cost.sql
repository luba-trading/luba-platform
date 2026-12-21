-- Approving a stock loss of an investor's produce now releases its cost
-- =====================================================================
-- `review_stock_loss()` (20261215130100) is how a stock loss now happens: a hub manager or an
-- admin requests it and a different admin approves it. Approving removes the grams from
-- `lot_movements`. For stock the PLATFORM owns that is the whole job. For stock an INVESTOR owns it
-- is not: their holding also carries a cost basis (`lot_costs`, `lot_cost_movements`), which every
-- other way grams leave a holding releases alongside the grams (a sale, a collection, the daily
-- storage-loss job, and `post_exceptional_loss()`). Approving a loss did not. So after approving
-- a 10 kg loss of an investor's produce, the investor held 90 kg and the books still carried the
-- cost of 100 kg: the cost of the lost 10 kg sat there for good, understating the profit or
-- overstating the loss on whatever they held or sold next.
--
-- It also skipped a protection the other paths have. `_release_lot_cost()` refuses to write off
-- produce whose cost nobody knows ("it would create a loss, and a tax deduction, from nothing")
-- until the opening cost is recorded or the platform settings say it is not needed. Approving a
-- loss of such a holding went straight through.
--
-- This replaces `review_stock_loss()` with the same function plus the release, for investor-owned
-- stock only, in the same transaction as the movement. If the cost cannot be released the whole
-- approval is refused and the request stays pending. Nothing else changes: who can request, who
-- can decide, the second-admin rule and the stock checks are as before.
--
-- Losses approved BEFORE this migration did not release cost. See the check in RUNBOOK §7.

create or replace function public.review_stock_loss(_request_id uuid, _approve boolean, _note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _r public.stock_loss_requests;
  _group uuid := gen_random_uuid();
  _note_clean text := nullif(trim(coalesce(_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide a stock loss' using errcode = 'insufficient_privilege';
  end if;
  select * into _r from public.stock_loss_requests where id = _request_id for update;
  if not found then raise exception 'Stock loss request not found'; end if;
  if _r.status <> 'pending' then raise exception 'This request is already %', _r.status; end if;
  if _r.requested_by = _me then
    raise exception 'A different admin must decide a stock loss you requested' using errcode = 'insufficient_privilege';
  end if;

  if _approve then
    -- The stock may have moved since the request; check again, then post the movement.
    if public._stock_loss_balance(_r.lot_id, _r.owner_kind, _r.owner_id, _r.state) < _r.grams then
      raise exception 'Only % g is now available, so this loss can no longer be approved. Reject it and request again.',
        public._stock_loss_balance(_r.lot_id, _r.owner_kind, _r.owner_id, _r.state);
    end if;
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values (_r.lot_id, _group, _r.owner_kind, _r.owner_id, _r.state, -_r.grams, 'storage_loss',
            coalesce(_r.reference, 'stock-loss:' || _r.id::text), _r.reason, _me);

    -- An investor's holding carries a cost basis, which goes with the grams. Refused (and the
    -- movement above rolled back with it) when the holding has no recorded cost.
    if _r.owner_kind = 'investor' then
      perform public._release_lot_cost(_r.lot_id, _r.owner_id, _r.grams, 'storage_loss', null,
                                       'stock_loss_request:' || _r.id::text);
    end if;
  elsif _note_clean is null then
    raise exception 'Add a note explaining why the loss is rejected';
  end if;

  update public.stock_loss_requests
     set status = case when _approve then 'approved' else 'rejected' end,
         decided_by = _me, decided_at = now(), decision_note = _note_clean,
         movement_group = case when _approve then _group end
   where id = _r.id;
end;
$$;
revoke all on function public.review_stock_loss(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.review_stock_loss(uuid, boolean, text) to authenticated;
