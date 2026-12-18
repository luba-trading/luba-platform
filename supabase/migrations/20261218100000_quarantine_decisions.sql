-- =====================================================================
-- Quarantine decisions: show what was released or rejected, and why
-- =====================================================================
-- resolve_quarantine() records every decision in the append-only stock ledger
-- (lot_movements: 'quarantine_release' / 'quarantine_reject', with the note and
-- the admin). But once a lot leaves quarantine nothing read those rows back, so a
-- rejected quantity just disappeared from the Quarantine screen with no trace.
--
-- One row per decision. A release writes two ledger rows (out of quarantined, into
-- available); the 'quarantined' one is the decision. A reject writes only the one.
-- =====================================================================

create or replace function public.list_quarantine_decisions(
  _hub_id uuid default null, _limit int default 50
)
returns table (
  lot_id          uuid,
  lot_code        text,
  hub_id          uuid,
  commodity_id    uuid,
  arrangement     public.supply_arrangement,
  farmer_name     text,
  decision        text,
  grams           bigint,
  note            text,
  decided_by_name text,
  decided_at      timestamptz
)
language sql stable security definer set search_path = '' as $$
  select m.lot_id, l.lot_code, m.hub_id, m.commodity_id, l.arrangement, f.full_name,
         case m.movement_type when 'quarantine_reject' then 'rejected' else 'released' end,
         (-m.grams)::bigint, m.note, coalesce(p.full_name, p.email), m.created_at
  from public.lot_movements m
  join public.stock_lots l on l.id = m.lot_id
  left join public.farmers f on f.id = l.farmer_id
  left join public.profiles p on p.id = m.created_by
  where m.state = 'quarantined'
    and m.grams < 0
    and m.movement_type in ('quarantine_release', 'quarantine_reject')
    and (_hub_id is null or m.hub_id = _hub_id)
    and (public.can_read_all() or public.is_hub_manager_of(m.hub_id))
  order by m.created_at desc, m.id desc
  limit least(greatest(coalesce(_limit, 50), 1), 200);
$$;

revoke all on function public.list_quarantine_decisions(uuid, int) from public, anon, authenticated;
grant execute on function public.list_quarantine_decisions(uuid, int) to authenticated;

notify pgrst, 'reload schema';
