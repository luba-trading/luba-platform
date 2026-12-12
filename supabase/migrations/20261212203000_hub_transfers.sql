-- Inter-warehouse transfers (BUSINESS_DECISIONS 4.2)
-- ===================================================
-- Request -> approve -> dispatch -> receive (with partial receipt / discrepancy).
-- Stock in transit is not available for sale. Transfer does not change ownership.
--
-- Implementation notes:
-- - Dispatch moves selected source-lot grams from available to in_transit (same owner).
-- - Receipt creates a destination lot (parent_lot_id = source lot, destination hub)
--   and moves grams from source-lot in_transit to destination-lot available.
-- - Lot movement hub_id is always derived from the lot, so destination movements must
--   be recorded against the destination lot.
-- - Partial receipts leave remaining grams in transit; a follow-up receipt can close them.
-- - A short close records a discrepancy (investigation/adjustment is an ops decision).

create type public.hub_transfer_status as enum (
  'requested',
  'approved',
  'in_transit',
  'partially_received',
  'received',
  'cancelled'
);

create table public.hub_transfers (
  id                   uuid primary key default gen_random_uuid(),
  client_request_id    uuid not null,
  source_hub_id        uuid not null references public.hubs (id) on delete restrict,
  destination_hub_id   uuid not null references public.hubs (id) on delete restrict,
  commodity_id         uuid not null references public.commodities (id) on delete restrict,
  owner_kind           public.stock_owner_kind not null,
  owner_id             uuid references public.profiles (id) on delete restrict,
  requested_grams      bigint not null check (requested_grams > 0),
  dispatched_grams     bigint not null default 0 check (dispatched_grams >= 0),
  received_grams       bigint not null default 0 check (received_grams >= 0),
  discrepancy_grams    bigint not null default 0 check (discrepancy_grams >= 0),
  status               public.hub_transfer_status not null default 'requested',
  reference            text,
  note                 text,
  receipt_note         text,
  receipt_condition    text,
  requested_by         uuid not null references public.profiles (id) on delete restrict,
  requested_at         timestamptz not null default now(),
  approved_by          uuid references public.profiles (id) on delete restrict,
  approved_at          timestamptz,
  dispatched_by        uuid references public.profiles (id) on delete restrict,
  dispatched_at        timestamptz,
  received_by          uuid references public.profiles (id) on delete restrict,
  received_at          timestamptz,
  cancelled_by         uuid references public.profiles (id) on delete restrict,
  cancelled_at         timestamptz,
  cancel_reason        text,
  updated_at           timestamptz not null default now(),
  constraint hub_transfers_hubs_different check (source_hub_id <> destination_hub_id),
  constraint hub_transfers_owner_matches_kind check ((owner_kind = 'luba') = (owner_id is null)),
  constraint hub_transfers_client_uq unique (source_hub_id, client_request_id),
  constraint hub_transfers_dispatched_le_requested check (dispatched_grams <= requested_grams),
  constraint hub_transfers_received_le_dispatched check (received_grams + discrepancy_grams <= dispatched_grams)
);

create index hub_transfers_source_idx on public.hub_transfers (source_hub_id, requested_at desc);
create index hub_transfers_dest_idx on public.hub_transfers (destination_hub_id, requested_at desc);
create index hub_transfers_status_idx on public.hub_transfers (status, requested_at desc);

create table public.hub_transfer_lot_allocations (
  id                   uuid primary key default gen_random_uuid(),
  transfer_id          uuid not null references public.hub_transfers (id) on delete restrict,
  source_lot_id        uuid not null references public.stock_lots (id) on delete restrict,
  destination_lot_id   uuid references public.stock_lots (id) on delete restrict,
  dispatched_grams     bigint not null check (dispatched_grams > 0),
  received_grams       bigint not null default 0 check (received_grams >= 0),
  discrepancy_grams    bigint not null default 0 check (discrepancy_grams >= 0),
  created_at           timestamptz not null default now(),
  constraint hub_transfer_lot_allocations_received_le_dispatched
    check (received_grams + discrepancy_grams <= dispatched_grams)
);

create index hub_transfer_lot_allocations_transfer_idx
  on public.hub_transfer_lot_allocations (transfer_id);

alter table public.hub_transfers enable row level security;
alter table public.hub_transfer_lot_allocations enable row level security;

-- Source/destination hub managers and admins/auditors can see transfers.
create policy hub_transfers_select on public.hub_transfers
  for select to authenticated
  using (
    public.can_read_all()
    or public.is_hub_manager_of(source_hub_id)
    or public.is_hub_manager_of(destination_hub_id)
  );

create policy hub_transfer_lot_allocations_select on public.hub_transfer_lot_allocations
  for select to authenticated
  using (
    exists (
      select 1 from public.hub_transfers t
      where t.id = transfer_id
        and (public.can_read_all() or public.is_hub_manager_of(t.source_hub_id) or public.is_hub_manager_of(t.destination_hub_id))
    )
  );

revoke insert, update, delete, truncate on public.hub_transfers, public.hub_transfer_lot_allocations from anon, authenticated;
revoke all on public.hub_transfers, public.hub_transfer_lot_allocations from anon;
grant select on public.hub_transfers, public.hub_transfer_lot_allocations to authenticated;

create trigger hub_transfers_no_delete before delete on public.hub_transfers
  for each row execute function public.forbid_mutation();
create trigger hub_transfers_no_truncate before truncate on public.hub_transfers
  for each statement execute function public.forbid_mutation();
create trigger audit_hub_transfers after insert or update on public.hub_transfers
  for each row execute function public.audit_row_change();

create trigger hub_transfer_lot_allocations_no_delete before delete on public.hub_transfer_lot_allocations
  for each row execute function public.forbid_mutation();
create trigger hub_transfer_lot_allocations_no_truncate before truncate on public.hub_transfer_lot_allocations
  for each statement execute function public.forbid_mutation();
create trigger audit_hub_transfer_lot_allocations after insert or update on public.hub_transfer_lot_allocations
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public._assert_transfer_actor(_hub_id uuid, _label text)
returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Sign in to %', _label using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'You do not manage this hub' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

revoke all on function public._assert_transfer_actor(uuid, text) from public, anon, authenticated;
grant execute on function public._assert_transfer_actor(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Request
-- ---------------------------------------------------------------------
create or replace function public.request_hub_transfer(
  _client_request_id uuid,
  _source_hub_id uuid,
  _destination_hub_id uuid,
  _commodity_code text,
  _owner_kind public.stock_owner_kind,
  _owner_id uuid,
  _quantity_kg numeric,
  _reference text default null,
  _note text default null
) returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _commodity_id uuid;
  _grams bigint;
  _existing public.hub_transfers;
  _row public.hub_transfers;
begin
  perform public._assert_transfer_actor(_source_hub_id, 'request a transfer');

  if _client_request_id is null then
    raise exception 'Missing transfer request id';
  end if;
  if _destination_hub_id is null or _destination_hub_id = _source_hub_id then
    raise exception 'Choose a different destination hub';
  end if;
  if not exists (select 1 from public.hubs h where h.id = _destination_hub_id and h.is_active) then
    raise exception 'Destination hub is not active';
  end if;

  select t.* into _existing
  from public.hub_transfers t
  where t.source_hub_id = _source_hub_id and t.client_request_id = _client_request_id;
  if found then
    return _existing;
  end if;

  select c.id into _commodity_id
  from public.commodities c
  where upper(c.code) = upper(trim(_commodity_code)) and c.is_active;
  if _commodity_id is null then
    raise exception 'Unknown or inactive commodity';
  end if;

  -- Investor cost basis and farmer consignment payables are kept per lot, and a transfer
  -- creates a new lot at the destination. Until those follow the stock, only Luba-owned
  -- stock can move between hubs (an investor could otherwise no longer sell what moved).
  if _owner_kind <> 'luba' then
    raise exception 'Only Luba-owned stock can be transferred between hubs for now';
  end if;
  if (_owner_kind = 'luba') <> (_owner_id is null) then
    raise exception 'Owner does not match owner kind';
  end if;
  if _owner_kind = 'investor' and not exists (select 1 from public.profiles p where p.id = _owner_id) then
    raise exception 'Owner profile not found';
  end if;
  if _owner_kind = 'farmer' and not exists (select 1 from public.farmers f where f.id = _owner_id) then
    raise exception 'Farmer owner not found';
  end if;

  _grams := round(_quantity_kg * 1000);
  if _grams is null or _grams <= 0 then
    raise exception 'Quantity must be greater than zero';
  end if;

  insert into public.hub_transfers (
    client_request_id, source_hub_id, destination_hub_id, commodity_id,
    owner_kind, owner_id, requested_grams, reference, note, requested_by
  ) values (
    _client_request_id, _source_hub_id, _destination_hub_id, _commodity_id,
    _owner_kind, _owner_id, _grams, nullif(trim(_reference), ''), nullif(trim(_note), ''), _me
  ) returning * into _row;

  return _row;
end;
$$;

revoke all on function public.request_hub_transfer(uuid, uuid, uuid, text, public.stock_owner_kind, uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.request_hub_transfer(uuid, uuid, uuid, text, public.stock_owner_kind, uuid, numeric, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Approve (admin)
-- ---------------------------------------------------------------------
create or replace function public.approve_hub_transfer(_transfer_id uuid)
returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _row public.hub_transfers;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can approve transfers' using errcode = 'insufficient_privilege';
  end if;

  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if _t.status <> 'requested' then
    raise exception 'Only requested transfers can be approved';
  end if;
  if _t.requested_by = _me then
    raise exception 'A different admin must approve this transfer';
  end if;

  update public.hub_transfers
     set status = 'approved',
         approved_by = _me,
         approved_at = now(),
         updated_at = now()
   where id = _transfer_id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.approve_hub_transfer(uuid) from public, anon, authenticated;
grant execute on function public.approve_hub_transfer(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Dispatch: move available -> in_transit at source hub (no ownership change).
-- ---------------------------------------------------------------------
create or replace function public.dispatch_hub_transfer(_transfer_id uuid)
returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _row public.hub_transfers;
  _group uuid := gen_random_uuid();
  _remaining bigint;
  _take bigint;
  r record;
begin
  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;

  perform public._assert_transfer_actor(_t.source_hub_id, 'dispatch a transfer');

  if _t.status <> 'approved' then
    raise exception 'Only approved transfers can be dispatched';
  end if;

  perform public._lock_stock(_t.source_hub_id, _t.commodity_id);

  _remaining := _t.requested_grams;

  for r in
    select b.lot_id, b.grams
    from public.lot_balances b
    join public.stock_lots l on l.id = b.lot_id
    where b.hub_id = _t.source_hub_id
      and b.commodity_id = _t.commodity_id
      and b.owner_kind = _t.owner_kind
      and b.owner_id is not distinct from _t.owner_id
      and b.state = 'available'
      and b.grams > 0
    order by l.received_at asc, l.id asc
    for update of l
  loop
    exit when _remaining <= 0;
    _take := least(r.grams, _remaining);

    insert into public.hub_transfer_lot_allocations (transfer_id, source_lot_id, dispatched_grams)
    values (_transfer_id, r.lot_id, _take);

    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values (r.lot_id, _group, _t.owner_kind, _t.owner_id, 'available', -_take, 'transfer_out', _t.reference,
            coalesce(_t.note, 'Transfer dispatch'), _me);
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values (r.lot_id, _group, _t.owner_kind, _t.owner_id, 'in_transit', _take, 'transfer_out', _t.reference,
            coalesce(_t.note, 'Transfer dispatch'), _me);

    _remaining := _remaining - _take;
  end loop;

  if _remaining > 0 then
    raise exception 'Not enough available stock to dispatch (% kg short)', trim_scale(_remaining / 1000.0);
  end if;

  update public.hub_transfers
     set status = 'in_transit',
         dispatched_grams = requested_grams,
         dispatched_by = _me,
         dispatched_at = now(),
         updated_at = now()
   where id = _transfer_id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.dispatch_hub_transfer(uuid) from public, anon, authenticated;
grant execute on function public.dispatch_hub_transfer(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Receive (destination hub): moves in_transit (source lot) -> available (destination lot)
-- ---------------------------------------------------------------------
create or replace function public.receive_hub_transfer(
  _transfer_id       uuid,
  _received_grams    bigint,
  _receipt_condition text default null,
  _receipt_note      text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _remaining bigint;
  _left bigint;
  _take bigint;
  _group uuid := gen_random_uuid();
  _dest_lot uuid;
  _cond text := nullif(trim(coalesce(_receipt_condition, '')), '');
  _note text := nullif(trim(coalesce(_receipt_note, '')), '');
  _src public.stock_lots;
  a record;
begin
  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  perform public._assert_transfer_actor(_t.destination_hub_id, 'receive a transfer');
  if _t.status not in ('in_transit', 'partially_received') then
    raise exception 'This transfer is not awaiting receipt';
  end if;
  if _received_grams is null or _received_grams <= 0 then
    raise exception 'Enter the received quantity';
  end if;

  _remaining := _t.dispatched_grams - _t.received_grams - _t.discrepancy_grams;
  if _received_grams > _remaining then
    raise exception 'Cannot receive more than the quantity still in transit (% g)', _remaining;
  end if;

  _left := _received_grams;

  for a in
    select ta.*, (ta.dispatched_grams - ta.received_grams - ta.discrepancy_grams) as pending_grams
    from public.hub_transfer_lot_allocations ta
    join public.stock_lots l on l.id = ta.source_lot_id
    where ta.transfer_id = _t.id
      and (ta.dispatched_grams - ta.received_grams - ta.discrepancy_grams) > 0
    order by l.received_at asc, l.id asc
    for update of ta
  loop
    exit when _left <= 0;
    _take := least(_left, a.pending_grams);

    select * into _src from public.stock_lots where id = a.source_lot_id;

    -- Create a destination lot per receipt chunk (stock_lots is immutable).
    insert into public.stock_lots (
      lot_code, hub_id, commodity_id, arrangement, farmer_id, quality_grade,
      delivered_grams, accepted_grams, quarantined_grams, rejected_grams,
      rejection_reason, farmer_price_per_kg_ugx, parent_lot_id, reference, received_by, received_at
    ) values (
      'XFER-' || substr(replace(_t.id::text, '-', ''), 1, 8) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
      _t.destination_hub_id,
      _src.commodity_id,
      _src.arrangement,
      _src.farmer_id,
      _src.quality_grade,
      _take,
      _take,
      0,
      0,
      null,
      _src.farmer_price_per_kg_ugx,
      _src.id,
      coalesce(_t.reference, _t.id::text),
      _me,
      now()
    ) returning id into _dest_lot;

    if a.destination_lot_id is null then
      update public.hub_transfer_lot_allocations
         set destination_lot_id = _dest_lot
       where id = a.id;
    end if;

    -- Move in_transit out of source lot and into destination lot as available.
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (a.source_lot_id, _group, _t.owner_kind, _t.owner_id, 'in_transit', -_take, 'transfer_in', _t.id::text, coalesce(_note, 'Transfer received'), _me),
      (_dest_lot,       _group, _t.owner_kind, _t.owner_id, 'available',   _take, 'transfer_in', _t.id::text, coalesce(_note, 'Transfer received'), _me);

    update public.hub_transfer_lot_allocations
       set received_grams = received_grams + _take
     where id = a.id;

    _left := _left - _take;
  end loop;

  if _left > 0 then
    raise exception 'Could not allocate receipt across transfer lots (% g remaining)', _left;
  end if;

  update public.hub_transfers
     set received_grams = received_grams + _received_grams,
         receipt_condition = coalesce(_cond, receipt_condition),
         receipt_note = coalesce(_note, receipt_note),
         received_by = _me,
         received_at = now(),
         status = case
           when (received_grams + _received_grams + discrepancy_grams) >= dispatched_grams then 'received'::public.hub_transfer_status
           else 'partially_received'::public.hub_transfer_status
         end,
         updated_at = now()
   where id = _t.id;
end;
$$;

revoke all on function public.receive_hub_transfer(uuid, bigint, text, text) from public, anon, authenticated;
grant execute on function public.receive_hub_transfer(uuid, bigint, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Close discrepancy (admin): write off remaining in-transit grams as count adjustment.
-- ---------------------------------------------------------------------
create or replace function public.close_hub_transfer_discrepancy(
  _transfer_id uuid,
  _note text
) returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _row public.hub_transfers;
  _remaining bigint;
  _left bigint;
  _take bigint;
  _group uuid := gen_random_uuid();
  _note_clean text := nullif(trim(coalesce(_note, '')), '');
  a record;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can close transfer discrepancies' using errcode = 'insufficient_privilege';
  end if;
  if _note_clean is null then
    raise exception 'A discrepancy note is required';
  end if;

  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if _t.status not in ('in_transit', 'partially_received') then
    raise exception 'Only in-transit transfers can be closed with a discrepancy';
  end if;

  _remaining := _t.dispatched_grams - _t.received_grams - _t.discrepancy_grams;
  if _remaining <= 0 then
    raise exception 'No remaining in-transit quantity to close';
  end if;

  _left := _remaining;

  for a in
    select ta.*, (ta.dispatched_grams - ta.received_grams - ta.discrepancy_grams) as pending_grams
    from public.hub_transfer_lot_allocations ta
    join public.stock_lots l on l.id = ta.source_lot_id
    where ta.transfer_id = _t.id
      and (ta.dispatched_grams - ta.received_grams - ta.discrepancy_grams) > 0
    order by l.received_at asc, l.id asc
    for update of ta
  loop
    exit when _left <= 0;
    _take := least(_left, a.pending_grams);

    -- Remove missing grams from in_transit on the source lot (count adjustment / loss).
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (a.source_lot_id, _group, _t.owner_kind, _t.owner_id, 'in_transit', -_take, 'count_adjustment',
       _t.id::text, _note_clean, _me);

    update public.hub_transfer_lot_allocations
       set discrepancy_grams = discrepancy_grams + _take
     where id = a.id;

    _left := _left - _take;
  end loop;

  if _left > 0 then
    raise exception 'Could not allocate discrepancy across transfer lots (% g remaining)', _left;
  end if;

  update public.hub_transfers
     set discrepancy_grams = discrepancy_grams + _remaining,
         receipt_note = coalesce(receipt_note, _note_clean),
         status = 'received',
         updated_at = now()
   where id = _t.id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.close_hub_transfer_discrepancy(uuid, text) from public, anon, authenticated;
grant execute on function public.close_hub_transfer_discrepancy(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Cancel (before dispatch)
-- ---------------------------------------------------------------------
create or replace function public.cancel_hub_transfer(
  _transfer_id uuid,
  _reason text default null
) returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _row public.hub_transfers;
begin
  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;

  perform public._assert_transfer_actor(_t.source_hub_id, 'cancel a transfer');

  if _t.status not in ('requested', 'approved') then
    raise exception 'Only requested or approved transfers can be cancelled';
  end if;

  update public.hub_transfers
     set status = 'cancelled',
         cancelled_by = _me,
         cancelled_at = now(),
         cancel_reason = nullif(trim(coalesce(_reason, '')), ''),
         updated_at = now()
   where id = _t.id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.cancel_hub_transfer(uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_hub_transfer(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Read functions
-- ---------------------------------------------------------------------
create or replace function public.list_hub_transfers(
  _hub_id uuid default null,
  _status public.hub_transfer_status default null,
  _limit integer default 100
) returns table (
  id uuid,
  client_request_id uuid,
  source_hub_id uuid,
  source_hub_code text,
  source_hub_name text,
  destination_hub_id uuid,
  destination_hub_code text,
  destination_hub_name text,
  commodity_id uuid,
  commodity_code text,
  commodity_name text,
  owner_kind public.stock_owner_kind,
  owner_id uuid,
  requested_grams bigint,
  dispatched_grams bigint,
  received_grams bigint,
  discrepancy_grams bigint,
  status public.hub_transfer_status,
  reference text,
  note text,
  receipt_note text,
  receipt_condition text,
  requested_by uuid,
  requested_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  dispatched_by uuid,
  dispatched_at timestamptz,
  received_by uuid,
  received_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text
)
language sql stable security definer set search_path = ''
as $$
  select
    t.id,
    t.client_request_id,
    t.source_hub_id,
    sh.code as source_hub_code,
    sh.name as source_hub_name,
    t.destination_hub_id,
    dh.code as destination_hub_code,
    dh.name as destination_hub_name,
    t.commodity_id,
    c.code as commodity_code,
    c.name as commodity_name,
    t.owner_kind,
    t.owner_id,
    t.requested_grams,
    t.dispatched_grams,
    t.received_grams,
    t.discrepancy_grams,
    t.status,
    t.reference,
    t.note,
    t.receipt_note,
    t.receipt_condition,
    t.requested_by,
    t.requested_at,
    t.approved_by,
    t.approved_at,
    t.dispatched_by,
    t.dispatched_at,
    t.received_by,
    t.received_at,
    t.cancelled_by,
    t.cancelled_at,
    t.cancel_reason
  from public.hub_transfers t
  join public.hubs sh on sh.id = t.source_hub_id
  join public.hubs dh on dh.id = t.destination_hub_id
  join public.commodities c on c.id = t.commodity_id
  where (_status is null or t.status = _status)
    and (
      public.can_read_all()
      or public.is_hub_manager_of(t.source_hub_id)
      or public.is_hub_manager_of(t.destination_hub_id)
    )
    and (
      _hub_id is null
      or t.source_hub_id = _hub_id
      or t.destination_hub_id = _hub_id
    )
  order by t.requested_at desc
  limit least(greatest(coalesce(_limit, 100), 1), 500);
$$;

revoke all on function public.list_hub_transfers(uuid, public.hub_transfer_status, integer) from public, anon, authenticated;
grant execute on function public.list_hub_transfers(uuid, public.hub_transfer_status, integer) to authenticated;
