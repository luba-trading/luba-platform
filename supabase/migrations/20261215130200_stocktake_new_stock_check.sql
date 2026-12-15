-- Stocktake approval compared only the lines in the snapshot with current stock, so stock added after
-- the snapshot was never noticed. It is now refused until a new session is created.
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

  -- Stock that was not in the snapshot (a delivery, a transfer in, a new owner or state) has no line, so
  -- the check below would never see it. Refuse if the hub now holds anything the session did not count.
  if exists (
    select 1
    from public.lot_movements m
    join public.stock_lots l on l.id = m.lot_id
    where l.hub_id = _s.hub_id
      and (_s.commodity_id is null or l.commodity_id = _s.commodity_id)
      and m.state in ('available', 'reserved', 'quarantined')
    group by m.lot_id, m.owner_kind, m.owner_id, m.state
    having sum(m.grams) <> 0
       and not exists (
         select 1 from public.stocktake_lines sl
         where sl.session_id = _s.id and sl.lot_id = m.lot_id and sl.owner_kind = m.owner_kind
           and sl.owner_id is not distinct from m.owner_id and sl.state = m.state)
  ) then
    raise exception 'Stock has arrived at this hub since the stocktake snapshot. Create a new stocktake session.';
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
