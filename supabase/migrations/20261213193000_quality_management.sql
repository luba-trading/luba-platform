-- Quality management (Workstream 2)
-- ---------------------------------
-- Lot quality inspections/condition records + controlled stock loss/disposition.

create table if not exists public.lot_quality_inspections (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.stock_lots(id) on delete restrict,
  hub_id uuid not null references public.hubs(id) on delete restrict,
  condition text not null check (condition in ('good','watch','damaged','spoiled','infested','wet','contaminated','other')),
  quality_grade text,
  action_required text,
  notes text,
  recorded_by uuid not null references auth.users(id),
  recorded_at timestamptz not null default now()
);

alter table public.lot_quality_inspections enable row level security;

drop policy if exists lot_quality_inspections_select on public.lot_quality_inspections;
create policy lot_quality_inspections_select on public.lot_quality_inspections
  for select to authenticated using (public.is_admin() or public.is_hub_manager_of(hub_id));

drop policy if exists lot_quality_inspections_no_write on public.lot_quality_inspections;
create policy lot_quality_inspections_no_write on public.lot_quality_inspections
  for all to authenticated using (false) with check (false);

revoke all on public.lot_quality_inspections from anon, authenticated;
grant select on public.lot_quality_inspections to authenticated;

create index if not exists lot_quality_inspections_lot_idx on public.lot_quality_inspections(lot_id, recorded_at desc);
create index if not exists lot_quality_inspections_hub_idx on public.lot_quality_inspections(hub_id, recorded_at desc);

drop trigger if exists trg_audit_lot_quality_inspections on public.lot_quality_inspections;
create trigger trg_audit_lot_quality_inspections after insert or update or delete on public.lot_quality_inspections
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_lot_quality_inspections on public.lot_quality_inspections;
create trigger trg_no_delete_lot_quality_inspections before delete on public.lot_quality_inspections
  for each row execute function public.forbid_mutation();

create or replace function public.record_lot_quality_inspection(
  _lot_id uuid,
  _condition text,
  _quality_grade text default null,
  _action_required text default null,
  _notes text default null
) returns public.lot_quality_inspections
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _lot public.stock_lots;
  _row public.lot_quality_inspections;
  _cond text := lower(trim(coalesce(_condition,'')));
begin
  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_lot.hub_id)) then
    raise exception 'Not allowed to record quality for this lot' using errcode = 'insufficient_privilege';
  end if;
  if _cond not in ('good','watch','damaged','spoiled','infested','wet','contaminated','other') then
    raise exception 'Invalid condition';
  end if;
  if nullif(trim(coalesce(_notes,'')),'') is null and nullif(trim(coalesce(_action_required,'')),'') is null and _cond not in ('good') then
    raise exception 'Provide notes or action required for non-good conditions';
  end if;

  insert into public.lot_quality_inspections (lot_id, hub_id, condition, quality_grade, action_required, notes, recorded_by)
  values (_lot.id, _lot.hub_id, _cond, nullif(trim(coalesce(_quality_grade,'')),''), nullif(trim(coalesce(_action_required,'')),''), nullif(trim(coalesce(_notes,'')),''), _me)
  returning * into _row;

  -- If a grade is supplied, keep the lot's current grade in sync.
  if nullif(trim(coalesce(_quality_grade,'')),'') is not null then
    update public.stock_lots set quality_grade = nullif(trim(_quality_grade),'') where id = _lot.id;
  end if;

  return _row;
end;
$$;

revoke all on function public.record_lot_quality_inspection(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.record_lot_quality_inspection(uuid,text,text,text,text) to authenticated;

create or replace function public.list_lot_quality_inspections(_lot_id uuid default null, _hub_id uuid default null, _limit integer default 100)
returns table (
  id uuid,
  lot_id uuid,
  lot_code text,
  hub_name text,
  commodity_name text,
  condition text,
  quality_grade text,
  action_required text,
  notes text,
  recorded_by_name text,
  recorded_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select q.id, q.lot_id, l.lot_code, h.name, c.name, q.condition, q.quality_grade, q.action_required, q.notes, p.full_name, q.recorded_at
  from public.lot_quality_inspections q
  join public.stock_lots l on l.id = q.lot_id
  join public.hubs h on h.id = q.hub_id
  join public.commodities c on c.id = l.commodity_id
  left join public.profiles p on p.id = q.recorded_by
  where (public.is_admin() or public.is_hub_manager_of(q.hub_id))
    and (_lot_id is null or q.lot_id = _lot_id)
    and (_hub_id is null or q.hub_id = _hub_id)
  order by q.recorded_at desc
  limit greatest(1, least(coalesce(_limit,100), 500));
$$;

revoke all on function public.list_lot_quality_inspections(uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.list_lot_quality_inspections(uuid,uuid,integer) to authenticated;

-- Record spoilage/damage/loss as an audited stock movement (storage_loss).
create or replace function public.record_stock_loss(
  _lot_id uuid,
  _owner_kind public.stock_owner_kind,
  _owner_id uuid,
  _state public.stock_state,
  _grams bigint,
  _reason text,
  _reference text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _lot public.stock_lots;
  _current bigint;
  _group uuid := gen_random_uuid();
  _movement_id bigint;
begin
  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_lot.hub_id)) then
    raise exception 'Not allowed to record stock loss for this lot' using errcode = 'insufficient_privilege';
  end if;
  if (_owner_kind = 'luba') <> (_owner_id is null) then
    raise exception 'Owner does not match owner kind';
  end if;
  if _state not in ('available','quarantined','reserved') then
    raise exception 'Loss can only be recorded from available, quarantined, or reserved stock';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity (grams) to remove';
  end if;
  if nullif(trim(coalesce(_reason,'')),'') is null then
    raise exception 'A reason is required for stock loss/disposition';
  end if;

  select coalesce(sum(m.grams), 0)::bigint into _current
  from public.lot_movements m
  where m.lot_id = _lot_id
    and m.owner_kind = _owner_kind
    and m.owner_id is not distinct from _owner_id
    and m.state = _state;
  if _current < _grams then
    raise exception 'Only % g available in that lot/owner/state', _current;
  end if;

  insert into public.lot_movements (
    lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by
  ) values (
    _lot_id, _group, _owner_kind, _owner_id, _state, -_grams, 'storage_loss',
    nullif(trim(coalesce(_reference,'')),''),
    trim(_reason),
    _me
  ) returning id into _movement_id;

  return _group;
end;
$$;

revoke all on function public.record_stock_loss(uuid,public.stock_owner_kind,uuid,public.stock_state,bigint,text,text) from public, anon, authenticated;
grant execute on function public.record_stock_loss(uuid,public.stock_owner_kind,uuid,public.stock_state,bigint,text,text) to authenticated;
