-- Stock losses need a second person. `record_stock_loss()` let any admin or the hub manager remove
-- farmer, investor or Luba stock at once, on their own say-so. A loss is now requested, and a
-- different admin approves it, which is when the stock actually leaves. `record_stock_loss()` stays
-- in the database for internal use but can no longer be called by a signed-in user.
create table public.stock_loss_requests (
  id            uuid primary key default gen_random_uuid(),
  lot_id        uuid not null references public.stock_lots (id),
  hub_id        uuid not null references public.hubs (id),
  owner_kind    public.stock_owner_kind not null,
  owner_id      uuid,
  state         public.stock_state not null,
  grams         bigint not null check (grams > 0),
  reason        text not null check (length(trim(reason)) > 0),
  reference     text,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  requested_by  uuid not null references public.profiles (id),
  requested_at  timestamptz not null default now(),
  decided_by    uuid references public.profiles (id),
  decided_at    timestamptz,
  decision_note text,
  movement_group uuid,
  constraint stock_loss_owner_chk check ((owner_kind = 'luba') = (owner_id is null)),
  constraint stock_loss_decision_chk check ((status = 'pending') = (decided_at is null))
);
create index stock_loss_requests_status_idx on public.stock_loss_requests (status, requested_at desc);
alter table public.stock_loss_requests enable row level security;
create policy stock_loss_requests_select on public.stock_loss_requests
  for select to authenticated using (public.can_read_all() or public.is_hub_manager_of(hub_id));

create or replace function public._stock_loss_balance(_lot uuid, _kind public.stock_owner_kind, _owner uuid, _state public.stock_state)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(m.grams), 0)::bigint from public.lot_movements m
  where m.lot_id = _lot and m.owner_kind = _kind and m.owner_id is not distinct from _owner and m.state = _state;
$$;
revoke all on function public._stock_loss_balance(uuid, public.stock_owner_kind, uuid, public.stock_state) from public, anon, authenticated;

create or replace function public.request_stock_loss(
  _lot_id uuid, _owner_kind public.stock_owner_kind, _owner_id uuid, _state public.stock_state,
  _grams bigint, _reason text, _reference text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _lot public.stock_lots;
  _id uuid;
begin
  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_lot.hub_id)) then
    raise exception 'Not allowed to request a stock loss for this lot' using errcode = 'insufficient_privilege';
  end if;
  if (_owner_kind = 'luba') <> (_owner_id is null) then raise exception 'Owner does not match owner kind'; end if;
  if _state not in ('available', 'quarantined', 'reserved') then
    raise exception 'Loss can only be requested from available, quarantined, or reserved stock';
  end if;
  if _grams is null or _grams <= 0 then raise exception 'Enter a positive quantity (grams) to remove'; end if;
  if nullif(trim(coalesce(_reason, '')), '') is null then raise exception 'A reason is required for stock loss'; end if;
  if public._stock_loss_balance(_lot_id, _owner_kind, _owner_id, _state) < _grams then
    raise exception 'Only % g available in that lot/owner/state', public._stock_loss_balance(_lot_id, _owner_kind, _owner_id, _state);
  end if;

  insert into public.stock_loss_requests (lot_id, hub_id, owner_kind, owner_id, state, grams, reason, reference, requested_by)
  values (_lot_id, _lot.hub_id, _owner_kind, _owner_id, _state, _grams, trim(_reason), nullif(trim(coalesce(_reference, '')), ''), _me)
  returning id into _id;
  return _id;
end;
$$;
revoke all on function public.request_stock_loss(uuid, public.stock_owner_kind, uuid, public.stock_state, bigint, text, text) from public, anon, authenticated;
grant execute on function public.request_stock_loss(uuid, public.stock_owner_kind, uuid, public.stock_state, bigint, text, text) to authenticated;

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

create or replace function public.cancel_stock_loss_request(_request_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.stock_loss_requests
     set status = 'cancelled', decided_by = auth.uid(), decided_at = now()
   where id = _request_id and status = 'pending' and requested_by = auth.uid();
  if not found then raise exception 'Only your own pending request can be cancelled'; end if;
end;
$$;
revoke all on function public.cancel_stock_loss_request(uuid) from public, anon, authenticated;
grant execute on function public.cancel_stock_loss_request(uuid) to authenticated;

create or replace function public.list_stock_loss_requests()
returns table (
  id uuid, status text, lot_code text, hub_name text, commodity_name text, owner_kind public.stock_owner_kind,
  owner_id uuid, state public.stock_state, grams bigint, reason text, requested_by uuid, requested_by_name text,
  requested_at timestamptz, decided_by_name text, decided_at timestamptz, decision_note text
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can view stock loss requests' using errcode = 'insufficient_privilege';
  end if;
  return query
  select r.id, r.status, l.lot_code, h.name, c.name, r.owner_kind, r.owner_id, r.state, r.grams, r.reason,
         r.requested_by, coalesce(nullif(trim(rp.full_name), ''), rp.email), r.requested_at,
         coalesce(nullif(trim(dp.full_name), ''), dp.email), r.decided_at, r.decision_note
    from public.stock_loss_requests r
    join public.stock_lots l on l.id = r.lot_id
    join public.hubs h on h.id = r.hub_id
    join public.commodities c on c.id = l.commodity_id
    join public.profiles rp on rp.id = r.requested_by
    left join public.profiles dp on dp.id = r.decided_by
   order by (r.status = 'pending') desc, r.requested_at desc
   limit 200;
end;
$$;
revoke all on function public.list_stock_loss_requests() from public, anon, authenticated;
grant execute on function public.list_stock_loss_requests() to authenticated;

revoke execute on function public.record_stock_loss(uuid, public.stock_owner_kind, uuid, public.stock_state, bigint, text, text) from authenticated;
