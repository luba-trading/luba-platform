-- Closing a hub is a maker/checker decision. Historical records are retained.
-- UPDATE on is_active is removed from clients; only the functions below change it.
revoke update, delete on public.hubs from authenticated;
grant update (code, name, district) on public.hubs to authenticated;

create table public.hub_deactivation_requests (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  requested_by uuid not null references public.profiles(id),
  requested_at timestamptz not null default now(),
  reason text not null check (length(trim(reason)) > 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  decision_note text,
  check ((status = 'pending') = (decided_at is null))
);
create unique index one_pending_hub_deactivation on public.hub_deactivation_requests(hub_id) where status = 'pending';
alter table public.hub_deactivation_requests enable row level security;
create policy hub_deactivation_requests_read on public.hub_deactivation_requests for select to authenticated using (public.is_admin());
revoke all on public.hub_deactivation_requests from public, anon, authenticated;
grant select on public.hub_deactivation_requests to authenticated;
create trigger audit_hub_deactivation_requests after insert or update on public.hub_deactivation_requests
  for each row execute function public.audit_row_change();
create trigger hub_deactivation_no_delete before delete on public.hub_deactivation_requests
  for each row execute function public.forbid_mutation();

-- These are live blockers, checked again in the approval transaction. A farmer is
-- associated if registered at the hub OR ever delivered there; because payables
-- are per farmer rather than per hub, any non-zero farmer balance blocks closure.
create function public._hub_deactivation_blockers(_hub_id uuid)
returns table (blocker text, count bigint)
language sql stable security definer set search_path = '' as $$
  select 'Stock balances (any owner or state)', count(*) from public.lot_balances where hub_id = _hub_id and grams <> 0
  union all select 'Open transfers', count(*) from public.hub_transfers where (source_hub_id = _hub_id or destination_hub_id = _hub_id) and status::text in ('requested','approved','in_transit','partially_received')
  union all select 'Open collections', count(*) from public.collection_requests where hub_id = _hub_id and status::text in ('requested','approved','locked')
  union all select 'Open stocktakes', count(*) from public.stocktake_sessions where hub_id = _hub_id and status::text in ('draft','submitted')
  union all select 'Pending stock losses', count(*) from public.stock_loss_requests where hub_id = _hub_id and status = 'pending'
  union all select 'Open buy-back requests', count(*) from public.buyback_requests where hub_id = _hub_id and status::text in ('open','quoted','matched')
  union all select 'Open buy-back matches', count(*) from public.buyback_matches where hub_id = _hub_id and status::text = 'reserved'
  union all select 'Open marketplace listings', count(*) from public.marketplace_listings where hub_id = _hub_id and status::text in ('active','offer_pending')
  union all select 'Open bulk offers', count(*) from public.bulk_purchase_offers where hub_id = _hub_id and status::text in ('pending','under_review','negotiating','buyer_agreed','accepted')
  union all select 'Unfinished commercial sales', count(*) from public.commercial_sales where hub_id = _hub_id and status in ('draft','confirmed')
  union all select 'Pending staff invitations', count(*) from public.staff_invites where hub_id = _hub_id and status::text in ('pending','approved')
  union all select 'Unpaid farmer payouts', count(*) from public.farmer_payouts where hub_id = _hub_id and status::text in ('requested','approved')
  union all select 'Pending farmer credit requests', count(*) from public.farmer_credit_requests where hub_id = _hub_id and status::text = 'pending'
  union all select 'Pending farmer disbursements', count(*) from public.farmer_disbursement_requests where hub_id = _hub_id and status::text = 'pending'
  union all select 'Unsettled farmer obligations', count(*) from public.farmer_obligations where hub_id = _hub_id and status::text in ('open','partially_settled')
  union all select 'Associated farmers with unsettled balances', count(*) from public.money_accounts a
    where a.account_type = 'farmer_payable' and public._account_balance(a.id) <> 0
      and (exists (select 1 from public.farmers f where f.id = a.farmer_id and f.hub_id = _hub_id)
        or exists (select 1 from public.stock_lots l where l.farmer_id = a.farmer_id and l.hub_id = _hub_id));
$$;
revoke all on function public._hub_deactivation_blockers(uuid) from public, anon, authenticated;

create function public.hub_deactivation_blockers(_hub_id uuid)
returns table (blocker text, count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can review hub closure' using errcode = 'insufficient_privilege'; end if;
  if not exists (select 1 from public.hubs where id = _hub_id) then raise exception 'Hub not found'; end if;
  return query select b.blocker, b.count from public._hub_deactivation_blockers(_hub_id) b where b.count > 0;
end $$;
revoke all on function public.hub_deactivation_blockers(uuid) from public, anon, authenticated;
grant execute on function public.hub_deactivation_blockers(uuid) to authenticated;

create function public.request_hub_deactivation(_hub_id uuid, _reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare _id uuid; _active boolean;
begin
  if not public.is_admin() then raise exception 'Only admins can request hub closure' using errcode = 'insufficient_privilege'; end if;
  if nullif(trim(coalesce(_reason,'')), '') is null then raise exception 'Give a reason for closing the hub'; end if;
  select is_active into _active from public.hubs where id = _hub_id for update;
  if not found then raise exception 'Hub not found'; end if;
  if not _active then raise exception 'Hub is already inactive'; end if;
  insert into public.hub_deactivation_requests(hub_id, requested_by, reason) values (_hub_id, auth.uid(), trim(_reason)) returning id into _id;
  return _id;
end $$;
revoke all on function public.request_hub_deactivation(uuid,text) from public, anon, authenticated;
grant execute on function public.request_hub_deactivation(uuid,text) to authenticated;

create function public.review_hub_deactivation(_request_id uuid, _approve boolean, _note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare _r public.hub_deactivation_requests; _active boolean; _blockers text;
begin
  if not public.is_admin() then raise exception 'Only admins can review hub closure' using errcode = 'insufficient_privilege'; end if;
  if _approve is null then raise exception 'Choose approve or reject'; end if;
  select * into _r from public.hub_deactivation_requests where id = _request_id for update;
  if not found then raise exception 'Request not found'; end if;
  if _r.status <> 'pending' then raise exception 'Request is already %', _r.status; end if;
  if _r.requested_by = auth.uid() then raise exception 'A different admin must review the request' using errcode = 'insufficient_privilege'; end if;
  select is_active into _active from public.hubs where id = _r.hub_id for update;
  if _approve then
    if not _active then raise exception 'Hub is already inactive'; end if;
    select string_agg(format('%s: %s', blocker, count), '; ' order by blocker) into _blockers
      from public._hub_deactivation_blockers(_r.hub_id) where count > 0;
    if _blockers is not null then raise exception 'Resolve outstanding work before closing this hub: %', _blockers; end if;
    update public.hubs set is_active = false where id = _r.hub_id;
  elsif nullif(trim(coalesce(_note,'')), '') is null then
    raise exception 'Give a reason for rejection';
  end if;
  update public.hub_deactivation_requests set status = case when _approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(_note,'')), '') where id = _r.id;
end $$;
revoke all on function public.review_hub_deactivation(uuid,boolean,text) from public, anon, authenticated;
grant execute on function public.review_hub_deactivation(uuid,boolean,text) to authenticated;

create function public.cancel_hub_deactivation(_request_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can cancel hub closure' using errcode = 'insufficient_privilege'; end if;
  update public.hub_deactivation_requests set status = 'cancelled', decided_by = auth.uid(), decided_at = now()
  where id = _request_id and requested_by = auth.uid() and status = 'pending';
  if not found then raise exception 'Only your own pending request can be cancelled'; end if;
end $$;
revoke all on function public.cancel_hub_deactivation(uuid) from public, anon, authenticated;
grant execute on function public.cancel_hub_deactivation(uuid) to authenticated;

create function public.reactivate_hub(_hub_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can reactivate a hub' using errcode = 'insufficient_privilege'; end if;
  update public.hubs set is_active = true where id = _hub_id and not is_active;
  if not found then raise exception 'Hub not found or already active'; end if;
end $$;
revoke all on function public.reactivate_hub(uuid) from public, anon, authenticated;
grant execute on function public.reactivate_hub(uuid) to authenticated;

-- Serialize creation of hub work with closure approval. Each writer takes a share
-- lock on each referenced hub, then verifies that a new/open item has an active
-- hub. Approval's FOR UPDATE waits for such writers; later writers wait and then
-- see the inactive hub. Closed historical rows can still be maintained.
create function public._guard_hub_open_work() returns trigger
language plpgsql security definer set search_path = '' as $$
declare _j jsonb := to_jsonb(new); _h record; _open boolean;
begin
  _open := case when array_length(tg_argv, 1) is null then true else (_j->>'status') = any(tg_argv) end;
  for _h in
    select h.id, h.is_active from public.hubs h
    where h.id in (nullif(_j->>'hub_id','')::uuid, nullif(_j->>'source_hub_id','')::uuid, nullif(_j->>'destination_hub_id','')::uuid)
    order by h.id for share
  loop
    if _open and not _h.is_active then raise exception 'Hub % is inactive; reactivate it before starting work', _h.id; end if;
  end loop;
  return new;
end $$;
revoke all on function public._guard_hub_open_work() from public, anon, authenticated;

create trigger z_guard_hub_stock_lots before insert on public.stock_lots for each row execute function public._guard_hub_open_work();
create trigger z_guard_hub_lot_movements before insert on public.lot_movements for each row execute function public._guard_hub_open_work();
create trigger z_guard_hub_transfers before insert or update on public.hub_transfers for each row execute function public._guard_hub_open_work('requested','approved','in_transit','partially_received');
create trigger z_guard_hub_collections before insert or update on public.collection_requests for each row execute function public._guard_hub_open_work('requested','approved','locked');
create trigger z_guard_hub_stocktakes before insert or update on public.stocktake_sessions for each row execute function public._guard_hub_open_work('draft','submitted');
create trigger z_guard_hub_stock_losses before insert or update on public.stock_loss_requests for each row execute function public._guard_hub_open_work('pending');
create trigger z_guard_hub_buybacks before insert or update on public.buyback_requests for each row execute function public._guard_hub_open_work('open','quoted','matched');
create trigger z_guard_hub_buyback_matches before insert or update on public.buyback_matches for each row execute function public._guard_hub_open_work('reserved');
create trigger z_guard_hub_listings before insert or update on public.marketplace_listings for each row execute function public._guard_hub_open_work('active','offer_pending');
create trigger z_guard_hub_bulk_offers before insert or update on public.bulk_purchase_offers for each row execute function public._guard_hub_open_work('pending','under_review','negotiating','buyer_agreed','accepted');
create trigger z_guard_hub_commercial_sales before insert or update on public.commercial_sales for each row execute function public._guard_hub_open_work('draft','confirmed');
create trigger z_guard_hub_staff_invites before insert or update on public.staff_invites for each row execute function public._guard_hub_open_work('pending','approved');
create trigger z_guard_hub_farmer_payouts before insert or update on public.farmer_payouts for each row execute function public._guard_hub_open_work('requested','approved');
create trigger z_guard_hub_credit before insert or update on public.farmer_credit_requests for each row execute function public._guard_hub_open_work('pending');
create trigger z_guard_hub_disbursements before insert or update on public.farmer_disbursement_requests for each row execute function public._guard_hub_open_work('pending');
create trigger z_guard_hub_obligations before insert or update on public.farmer_obligations for each row execute function public._guard_hub_open_work('open','partially_settled');
create trigger z_guard_hub_farmers before insert or update of hub_id on public.farmers for each row execute function public._guard_hub_open_work();

-- A farmer account is shared across hubs. Serialize journal postings against
-- closure of every hub with which the farmer is associated, in UUID order. A
-- later transaction at another active hub can still use the farmer's account.
create function public._lock_farmer_hubs_for_journal() returns trigger
language plpgsql security definer set search_path = '' as $$
declare _farmer uuid;
begin
  select farmer_id into _farmer from public.money_accounts where id = new.account_id and account_type = 'farmer_payable';
  if _farmer is not null then
    perform h.id from public.hubs h where h.id in (
      select f.hub_id from public.farmers f where f.id = _farmer
      union select l.hub_id from public.stock_lots l where l.farmer_id = _farmer
    ) order by h.id for share;
  end if;
  return new;
end $$;
revoke all on function public._lock_farmer_hubs_for_journal() from public, anon, authenticated;
create trigger z_lock_farmer_hubs before insert on public.journal_lines for each row execute function public._lock_farmer_hubs_for_journal();

create function public.list_hub_deactivation_requests(_hub_id uuid)
returns table (id uuid, reason text, requested_at timestamptz, requester text, can_review boolean, can_cancel boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only admins can view hub closure requests' using errcode = 'insufficient_privilege'; end if;
  return query select r.id, r.reason, r.requested_at, coalesce(nullif(trim(p.full_name),''), p.email),
    r.requested_by <> auth.uid(), r.requested_by = auth.uid()
    from public.hub_deactivation_requests r join public.profiles p on p.id = r.requested_by
    where r.hub_id = _hub_id and r.status = 'pending';
end $$;
revoke all on function public.list_hub_deactivation_requests(uuid) from public, anon, authenticated;
grant execute on function public.list_hub_deactivation_requests(uuid) to authenticated;
