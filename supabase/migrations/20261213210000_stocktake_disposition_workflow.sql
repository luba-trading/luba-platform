-- Tighten stocktake variance disposition workflow (Workstream 2)
-- ==============================================================
-- Variance lines must carry a disposition reason. Approval records
-- physical-loss variances as storage_loss movements (not generic
-- count_adjustment) so the ledger matches the disposition.

alter table public.stocktake_lines
  add column if not exists disposition text;

do $$ begin
  alter table public.stocktake_lines
    add constraint stocktake_lines_disposition_check
    check (disposition is null or disposition in (
      'count_error','measurement_error','spillage','damage','theft','expired','found_stock','other'
    ));
exception when duplicate_object then null; end $$;

-- Replace count RPC (adds disposition arg; requires it when variance exists).
drop function if exists public.record_stocktake_count(uuid,bigint,text);
create or replace function public.record_stocktake_count(
  _line_id uuid,
  _counted_grams bigint,
  _note text default null,
  _disposition text default null
) returns public.stocktake_lines
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _line public.stocktake_lines;
  _session public.stocktake_sessions;
  _row public.stocktake_lines;
  _disp text := nullif(trim(coalesce(_disposition,'')), '');
begin
  select * into _line from public.stocktake_lines where id = _line_id for update;
  if not found then raise exception 'Stocktake line not found'; end if;
  select * into _session from public.stocktake_sessions where id = _line.session_id;
  if not found then raise exception 'Stocktake session not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_session.hub_id)) then
    raise exception 'Not allowed to count stock for this hub' using errcode = 'insufficient_privilege';
  end if;
  if _session.status <> 'draft' then
    raise exception 'Counts can only be recorded for a draft stocktake';
  end if;
  if _counted_grams is null or _counted_grams < 0 then
    raise exception 'Counted grams must be zero or more';
  end if;
  if _disp is not null and _disp not in ('count_error','measurement_error','spillage','damage','theft','expired','found_stock','other') then
    raise exception 'Invalid stocktake disposition';
  end if;
  if _counted_grams <> _line.system_grams and _disp is null then
    raise exception 'A disposition reason is required when the count differs from the system quantity';
  end if;
  if _counted_grams = _line.system_grams then
    _disp := null; -- no variance => no disposition
  end if;

  update public.stocktake_lines
     set counted_grams = _counted_grams,
         note = nullif(trim(coalesce(_note,'')), ''),
         disposition = _disp,
         counted_by = _me,
         counted_at = now()
   where id = _line_id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.record_stocktake_count(uuid,bigint,text,text) from public, anon, authenticated;
grant execute on function public.record_stocktake_count(uuid,bigint,text,text) to authenticated;

-- Submission requires a disposition for every variance line.
create or replace function public.submit_stocktake_session(_session_id uuid)
returns public.stocktake_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _s public.stocktake_sessions;
  _row public.stocktake_sessions;
  _uncounted integer;
  _undisposed integer;
begin
  select * into _s from public.stocktake_sessions where id = _session_id for update;
  if not found then raise exception 'Stocktake session not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_s.hub_id)) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if _s.status <> 'draft' then raise exception 'Only a draft stocktake can be submitted'; end if;
  select count(*) into _uncounted from public.stocktake_lines where session_id = _s.id and counted_grams is null;
  if _uncounted > 0 then
    raise exception 'All stocktake lines must be counted before submission (% uncounted)', _uncounted;
  end if;
  select count(*) into _undisposed
  from public.stocktake_lines
  where session_id = _s.id and counted_grams <> system_grams and disposition is null;
  if _undisposed > 0 then
    raise exception 'Variance lines must have a disposition reason before submission (% missing)', _undisposed;
  end if;
  update public.stocktake_sessions
     set status = 'submitted', submitted_by = _me, submitted_at = now()
   where id = _s.id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.submit_stocktake_session(uuid) from public, anon, authenticated;
grant execute on function public.submit_stocktake_session(uuid) to authenticated;

-- Approval requires disposition for variances and posts the right movement type.
create or replace function public.approve_stocktake_session(
  _session_id uuid,
  _note text default null
) returns public.stocktake_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _s public.stocktake_sessions;
  _row public.stocktake_sessions;
  _line record;
  _current bigint;
  _delta bigint;
  _group uuid := gen_random_uuid();
  _movement_type public.lot_movement_type;
  _reason text;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can approve a stocktake' using errcode = 'insufficient_privilege';
  end if;

  select * into _s from public.stocktake_sessions where id = _session_id for update;
  if not found then raise exception 'Stocktake session not found'; end if;
  if _s.status <> 'submitted' then
    raise exception 'Only a submitted stocktake can be approved';
  end if;
  if _s.submitted_by = _me then
    raise exception 'A different admin must approve a stocktake you submitted' using errcode = 'insufficient_privilege';
  end if;

  for _line in
    select l.*, sl.hub_id, sl.commodity_id as lot_commodity_id
    from public.stocktake_lines l
    join public.stock_lots sl on sl.id = l.lot_id
    where l.session_id = _s.id
    order by l.id
    for update
  loop
    if _line.counted_grams is null then
      raise exception 'Stocktake has an uncounted line';
    end if;

    select coalesce(sum(m.grams), 0)::bigint into _current
    from public.lot_movements m
    where m.lot_id = _line.lot_id
      and m.owner_kind = _line.owner_kind
      and m.owner_id is not distinct from _line.owner_id
      and m.state = _line.state;

    if _current <> _line.system_grams then
      raise exception 'Stock changed for lot % (% / % / %) since the stocktake snapshot (was %, now %). Create a new stocktake session.',
        _line.lot_id, _line.owner_kind, coalesce(_line.owner_id::text, 'luba'), _line.state, _line.system_grams, _current;
    end if;

    _delta := _line.counted_grams - _line.system_grams;
    if _delta = 0 then
      continue;
    end if;

    if _line.disposition is null then
      raise exception 'Variance line % is missing a disposition reason', _line.id;
    end if;

    -- Physical-loss dispositions map to storage_loss; count/measurement/found map to count_adjustment.
    if _delta < 0 and _line.disposition in ('spillage','damage','theft','expired') then
      _movement_type := 'storage_loss';
    else
      _movement_type := 'count_adjustment';
    end if;

    _reason := coalesce(nullif(trim(coalesce(_note,'')), ''), nullif(trim(coalesce(_line.note,'')), ''), 'Stocktake reconciliation');
    _reason := _reason || ' [disposition=' || _line.disposition || ']';

    insert into public.lot_movements (
      lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by
    ) values (
      _line.lot_id,
      _group,
      _line.owner_kind,
      _line.owner_id,
      _line.state,
      _delta,
      _movement_type,
      'stocktake:' || _s.id::text,
      _reason,
      _me
    );
  end loop;

  update public.stocktake_sessions
     set status = 'approved', approved_by = _me, approved_at = now(),
         note = coalesce(nullif(trim(coalesce(_note,'')), ''), note)
   where id = _s.id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.approve_stocktake_session(uuid,text) from public, anon, authenticated;
grant execute on function public.approve_stocktake_session(uuid,text) to authenticated;

-- Return disposition in line listing (return type changes => drop first).
drop function if exists public.list_stocktake_lines(uuid);
create or replace function public.list_stocktake_lines(_session_id uuid)
returns table (
  id uuid,
  lot_id uuid,
  lot_code text,
  commodity_name text,
  owner_kind public.stock_owner_kind,
  owner_id uuid,
  owner_label text,
  state public.stock_state,
  system_grams bigint,
  counted_grams bigint,
  variance_grams bigint,
  disposition text,
  note text,
  counted_by_name text,
  counted_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select
    l.id, l.lot_id, sl.lot_code, cm.name,
    l.owner_kind, l.owner_id,
    case
      when l.owner_kind = 'luba' then 'Luba'
      when l.owner_kind = 'farmer' then coalesce(f.full_name, 'Farmer')
      when l.owner_kind = 'investor' then coalesce(p.full_name, 'Investor')
      else l.owner_kind::text
    end as owner_label,
    l.state, l.system_grams, l.counted_grams,
    (l.counted_grams - l.system_grams) as variance_grams,
    l.disposition,
    l.note, cb.full_name, l.counted_at
  from public.stocktake_lines l
  join public.stocktake_sessions s on s.id = l.session_id
  join public.stock_lots sl on sl.id = l.lot_id
  join public.commodities cm on cm.id = sl.commodity_id
  left join public.farmers f on l.owner_kind = 'farmer' and f.id = l.owner_id
  left join public.profiles p on l.owner_kind = 'investor' and p.id = l.owner_id
  left join public.profiles cb on cb.id = l.counted_by
  where l.session_id = _session_id
    and (public.is_admin() or public.is_hub_manager_of(s.hub_id))
  order by sl.lot_code, l.owner_kind, l.state;
$$;

revoke all on function public.list_stocktake_lines(uuid) from public, anon, authenticated;
grant execute on function public.list_stocktake_lines(uuid) to authenticated;
