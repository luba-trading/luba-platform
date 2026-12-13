-- Warehouse stocktake / reconciliation (Workstream 2)
-- ==================================================
-- Physical stock count sessions per hub (optionally commodity).
-- Lines snapshot system balances per lot/owner/state; variances are
-- reconciled by posting audited count_adjustment movements on approval.

do $$ begin
  create type public.stocktake_status as enum ('draft', 'submitted', 'approved', 'cancelled');
exception when duplicate_object then null; end $$;

create table if not exists public.stocktake_sessions (
  id uuid primary key default gen_random_uuid(),
  hub_id uuid not null references public.hubs(id),
  commodity_id uuid references public.commodities(id),
  status public.stocktake_status not null default 'draft',
  note text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  submitted_by uuid references auth.users(id),
  submitted_at timestamptz,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  cancel_reason text
);

create table if not exists public.stocktake_lines (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.stocktake_sessions(id) on delete cascade,
  lot_id uuid not null references public.stock_lots(id),
  owner_kind public.stock_owner_kind not null,
  owner_id uuid,
  state public.stock_state not null,
  system_grams bigint not null,
  counted_grams bigint,
  variance_grams bigint generated always as (counted_grams - system_grams) stored,
  note text,
  counted_by uuid references auth.users(id),
  counted_at timestamptz,
  constraint stocktake_lines_count_nonneg check (counted_grams is null or counted_grams >= 0),
  constraint stocktake_lines_owner_shape check ((owner_kind = 'luba') = (owner_id is null)),
  constraint stocktake_lines_unique unique (session_id, lot_id, owner_kind, owner_id, state)
);

alter table public.stocktake_sessions enable row level security;
alter table public.stocktake_lines enable row level security;

drop policy if exists stocktake_sessions_select on public.stocktake_sessions;
create policy stocktake_sessions_select on public.stocktake_sessions
  for select to authenticated using (public.is_admin() or public.is_hub_manager_of(hub_id));
drop policy if exists stocktake_lines_select on public.stocktake_lines;
create policy stocktake_lines_select on public.stocktake_lines
  for select to authenticated using (
    exists (select 1 from public.stocktake_sessions s where s.id = session_id and (public.is_admin() or public.is_hub_manager_of(s.hub_id)))
  );

drop policy if exists stocktake_sessions_no_write on public.stocktake_sessions;
create policy stocktake_sessions_no_write on public.stocktake_sessions for all to authenticated using (false) with check (false);
drop policy if exists stocktake_lines_no_write on public.stocktake_lines;
create policy stocktake_lines_no_write on public.stocktake_lines for all to authenticated using (false) with check (false);

revoke all on public.stocktake_sessions, public.stocktake_lines from anon, authenticated;
grant select on public.stocktake_sessions, public.stocktake_lines to authenticated;

create index if not exists stocktake_sessions_hub_idx on public.stocktake_sessions(hub_id, created_at desc);
create index if not exists stocktake_lines_session_idx on public.stocktake_lines(session_id);

drop trigger if exists trg_audit_stocktake_sessions on public.stocktake_sessions;
create trigger trg_audit_stocktake_sessions after insert or update or delete on public.stocktake_sessions
  for each row execute function public.audit_row_change();
drop trigger if exists trg_audit_stocktake_lines on public.stocktake_lines;
create trigger trg_audit_stocktake_lines after insert or update or delete on public.stocktake_lines
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_stocktake_sessions on public.stocktake_sessions;
create trigger trg_no_delete_stocktake_sessions before delete on public.stocktake_sessions
  for each row execute function public.forbid_mutation();
drop trigger if exists trg_no_delete_stocktake_lines on public.stocktake_lines;
create trigger trg_no_delete_stocktake_lines before delete on public.stocktake_lines
  for each row execute function public.forbid_mutation();

create or replace function public.create_stocktake_session(
  _hub_id uuid,
  _commodity_id uuid default null,
  _note text default null
) returns public.stocktake_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _hub public.hubs;
  _session public.stocktake_sessions;
begin
  if not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'Only admins or the hub manager can create a stocktake' using errcode = 'insufficient_privilege';
  end if;
  select * into _hub from public.hubs where id = _hub_id;
  if not found then raise exception 'Hub not found'; end if;

  insert into public.stocktake_sessions (hub_id, commodity_id, note, created_by)
  values (_hub_id, _commodity_id, nullif(trim(coalesce(_note,'')),''), _me)
  returning * into _session;

  insert into public.stocktake_lines (session_id, lot_id, owner_kind, owner_id, state, system_grams)
  select
    _session.id,
    m.lot_id,
    m.owner_kind,
    m.owner_id,
    m.state,
    sum(m.grams)::bigint as system_grams
  from public.lot_movements m
  join public.stock_lots l on l.id = m.lot_id
  where l.hub_id = _hub_id
    and (_commodity_id is null or l.commodity_id = _commodity_id)
    and m.state in ('available','reserved','quarantined')
  group by m.lot_id, m.owner_kind, m.owner_id, m.state
  having sum(m.grams) <> 0;

  return _session;
end;
$$;

revoke all on function public.create_stocktake_session(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.create_stocktake_session(uuid,uuid,text) to authenticated;

create or replace function public.record_stocktake_count(
  _line_id uuid,
  _counted_grams bigint,
  _note text default null
) returns public.stocktake_lines
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _line public.stocktake_lines;
  _session public.stocktake_sessions;
  _row public.stocktake_lines;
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

  update public.stocktake_lines
     set counted_grams = _counted_grams,
         note = nullif(trim(coalesce(_note,'')), ''),
         counted_by = _me,
         counted_at = now()
   where id = _line_id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.record_stocktake_count(uuid,bigint,text) from public, anon, authenticated;
grant execute on function public.record_stocktake_count(uuid,bigint,text) to authenticated;

create or replace function public.submit_stocktake_session(_session_id uuid)
returns public.stocktake_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _s public.stocktake_sessions;
  _row public.stocktake_sessions;
  _uncounted integer;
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
  update public.stocktake_sessions
     set status = 'submitted', submitted_by = _me, submitted_at = now()
   where id = _s.id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.submit_stocktake_session(uuid) from public, anon, authenticated;
grant execute on function public.submit_stocktake_session(uuid) to authenticated;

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

    insert into public.lot_movements (
      lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by
    ) values (
      _line.lot_id,
      _group,
      _line.owner_kind,
      _line.owner_id,
      _line.state,
      _delta,
      'count_adjustment',
      'stocktake:' || _s.id::text,
      coalesce(nullif(trim(coalesce(_note,'')), ''), nullif(trim(coalesce(_line.note,'')), ''), 'Stocktake reconciliation adjustment'),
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

create or replace function public.cancel_stocktake_session(_session_id uuid, _reason text)
returns public.stocktake_sessions
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _s public.stocktake_sessions;
  _row public.stocktake_sessions;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can cancel a stocktake' using errcode = 'insufficient_privilege';
  end if;
  select * into _s from public.stocktake_sessions where id = _session_id for update;
  if not found then raise exception 'Stocktake session not found'; end if;
  if _s.status not in ('draft','submitted') then
    raise exception 'Only draft/submitted stocktakes can be cancelled';
  end if;
  update public.stocktake_sessions
     set status = 'cancelled', cancelled_by = _me, cancelled_at = now(), cancel_reason = nullif(trim(coalesce(_reason,'')),'')
   where id = _s.id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.cancel_stocktake_session(uuid,text) from public, anon, authenticated;
grant execute on function public.cancel_stocktake_session(uuid,text) to authenticated;

create or replace function public.list_stocktake_sessions(
  _hub_id uuid default null,
  _limit integer default 100
) returns table (
  id uuid,
  hub_id uuid,
  hub_name text,
  commodity_id uuid,
  commodity_name text,
  status public.stocktake_status,
  note text,
  created_by_name text,
  created_at timestamptz,
  submitted_by_name text,
  submitted_at timestamptz,
  approved_by_name text,
  approved_at timestamptz,
  line_count integer,
  variance_line_count integer,
  total_abs_variance_grams bigint
)
language sql stable security definer set search_path = ''
as $$
  select
    s.id, s.hub_id, h.name, s.commodity_id, c.name, s.status, s.note,
    cb.full_name, s.created_at,
    sb.full_name, s.submitted_at,
    ab.full_name, s.approved_at,
    count(l.id)::integer as line_count,
    count(*) filter (where l.counted_grams is not null and l.counted_grams <> l.system_grams)::integer as variance_line_count,
    coalesce(sum(abs(l.counted_grams - l.system_grams)) filter (where l.counted_grams is not null), 0)::bigint as total_abs_variance_grams
  from public.stocktake_sessions s
  join public.hubs h on h.id = s.hub_id
  left join public.commodities c on c.id = s.commodity_id
  left join public.stocktake_lines l on l.session_id = s.id
  left join public.profiles cb on cb.id = s.created_by
  left join public.profiles sb on sb.id = s.submitted_by
  left join public.profiles ab on ab.id = s.approved_by
  where (public.is_admin() or public.is_hub_manager_of(s.hub_id))
    and (_hub_id is null or s.hub_id = _hub_id)
  group by s.id, h.name, c.name, cb.full_name, sb.full_name, ab.full_name
  order by s.created_at desc
  limit greatest(1, least(coalesce(_limit,100), 500));
$$;

revoke all on function public.list_stocktake_sessions(uuid,integer) from public, anon, authenticated;
grant execute on function public.list_stocktake_sessions(uuid,integer) to authenticated;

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
