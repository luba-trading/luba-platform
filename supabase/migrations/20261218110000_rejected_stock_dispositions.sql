-- =====================================================================
-- What happens to stock rejected out of quarantine
-- =====================================================================
-- Agreed 18 December 2026 (docs/BUSINESS_DECISIONS.md section 3.1):
--   * An admin records what became of rejected stock: returned to the farmer,
--     held pending dispute, disposed of, or sold as lower-grade (salvage).
--   * One admin is enough; no second approver.
--   * For consignment stock the farmer bears any loss. Rejected stock never
--     enters the farmer's payable (it left their ledger when it was rejected), so
--     nothing is posted to the money ledger here.
--
-- Rejecting still writes one 'quarantine_reject' row to lot_movements and that
-- row is not touched. A disposition is a separate append-only record against the
-- lot, so every rejection made before this migration is covered automatically:
--   outstanding = rejected (quarantine_reject rows) - final dispositions.
-- 'held_pending_dispute' is a status, not an outcome: it does not reduce what is
-- outstanding. Quantities rejected at the delivery desk (stock_lots.rejected_grams)
-- never entered the ledger and are not tracked here.
-- =====================================================================

create type public.rejected_disposition as enum
  ('returned_to_farmer', 'held_pending_dispute', 'disposed', 'salvage_sold');

create table public.rejected_stock_dispositions (
  id                bigint generated always as identity primary key,
  lot_id            uuid not null references public.stock_lots (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id),
  commodity_id      uuid not null references public.commodities (id),
  disposition       public.rejected_disposition not null,
  grams             bigint not null check (grams > 0),
  note              text not null check (btrim(note) <> ''),
  client_request_id uuid not null,
  created_by        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now(),
  constraint rejected_disposition_request_uq unique (created_by, client_request_id)
);
create index rejected_dispositions_lot_idx on public.rejected_stock_dispositions (lot_id, id);

alter table public.rejected_stock_dispositions enable row level security;
-- No policies and no grants: clients read and write only through the functions below.
revoke all on public.rejected_stock_dispositions from public, anon, authenticated;

create trigger rejected_dispositions_no_update_delete before update or delete
  on public.rejected_stock_dispositions
  for each row execute function public.forbid_mutation();
create trigger rejected_dispositions_no_truncate before truncate
  on public.rejected_stock_dispositions
  for each statement execute function public.forbid_mutation();
create trigger audit_rejected_dispositions after insert on public.rejected_stock_dispositions
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Rejected stock per lot, and how much of it has no outcome yet
-- ---------------------------------------------------------------------
create or replace function public.list_rejected_stock(_hub_id uuid default null)
returns table (
  lot_id             uuid,
  lot_code           text,
  hub_id             uuid,
  commodity_id       uuid,
  arrangement        public.supply_arrangement,
  farmer_name        text,
  rejected_grams     bigint,
  dispositioned_grams bigint,
  outstanding_grams  bigint,
  is_held            boolean,
  last_note          text,
  rejected_at        timestamptz
)
language sql stable security definer set search_path = '' as $$
  with rej as (
    select m.lot_id, sum(-m.grams)::bigint as grams, max(m.created_at) as at
    from public.lot_movements m
    where m.movement_type = 'quarantine_reject' and m.grams < 0
    group by m.lot_id
  ), fin as (
    select d.lot_id, coalesce(sum(d.grams) filter (where d.disposition <> 'held_pending_dispute'), 0)::bigint as grams
    from public.rejected_stock_dispositions d
    group by d.lot_id
  ), last_ev as (
    select distinct on (d.lot_id) d.lot_id, d.disposition, d.note
    from public.rejected_stock_dispositions d
    order by d.lot_id, d.id desc
  )
  select l.id, l.lot_code, l.hub_id, l.commodity_id, l.arrangement, f.full_name,
         r.grams, coalesce(fi.grams, 0), r.grams - coalesce(fi.grams, 0),
         coalesce(le.disposition = 'held_pending_dispute', false), le.note, r.at
  from rej r
  join public.stock_lots l on l.id = r.lot_id
  left join fin fi on fi.lot_id = r.lot_id
  left join last_ev le on le.lot_id = r.lot_id
  left join public.farmers f on f.id = l.farmer_id
  where r.grams - coalesce(fi.grams, 0) > 0
    and (_hub_id is null or l.hub_id = _hub_id)
    and (public.can_read_all() or public.is_hub_manager_of(l.hub_id))
  order by r.at desc;
$$;

-- ---------------------------------------------------------------------
-- The record of what was decided
-- ---------------------------------------------------------------------
create or replace function public.list_rejected_dispositions(_hub_id uuid default null, _limit int default 50)
returns table (
  id              bigint,
  lot_id          uuid,
  lot_code        text,
  hub_id          uuid,
  commodity_id    uuid,
  farmer_name     text,
  disposition     public.rejected_disposition,
  grams           bigint,
  note            text,
  recorded_by_name text,
  recorded_at     timestamptz
)
language sql stable security definer set search_path = '' as $$
  select d.id, d.lot_id, l.lot_code, d.hub_id, d.commodity_id, f.full_name,
         d.disposition, d.grams, d.note, coalesce(p.full_name, p.email), d.created_at
  from public.rejected_stock_dispositions d
  join public.stock_lots l on l.id = d.lot_id
  left join public.farmers f on f.id = l.farmer_id
  left join public.profiles p on p.id = d.created_by
  where (_hub_id is null or d.hub_id = _hub_id)
    and (public.can_read_all() or public.is_hub_manager_of(d.hub_id))
  order by d.id desc
  limit least(greatest(coalesce(_limit, 50), 1), 200);
$$;

-- ---------------------------------------------------------------------
-- Recording an outcome (admins only; one admin is enough)
-- ---------------------------------------------------------------------
create or replace function public.record_rejected_disposition(
  _client_request_id uuid, _lot_id uuid, _disposition public.rejected_disposition,
  _grams bigint, _note text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  _lot public.stock_lots;
  _rejected bigint;
  _final bigint;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can record what happened to rejected stock'
      using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then raise exception 'Missing request id'; end if;
  if _disposition is null then raise exception 'Choose what happened to the stock'; end if;
  if _grams is null or _grams <= 0 then raise exception 'Enter a positive quantity'; end if;
  if coalesce(btrim(_note), '') = '' then raise exception 'Record a note (who collected it, how it was disposed of, the buyer, the dispute)'; end if;

  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;

  perform public._lock_stock(_lot.hub_id, _lot.commodity_id);

  if exists (select 1 from public.rejected_stock_dispositions
              where created_by = auth.uid() and client_request_id = _client_request_id) then
    return;   -- double tap / retry: already recorded
  end if;

  select coalesce(sum(-m.grams), 0) into _rejected
    from public.lot_movements m
   where m.lot_id = _lot_id and m.movement_type = 'quarantine_reject' and m.grams < 0;
  select coalesce(sum(d.grams), 0) into _final
    from public.rejected_stock_dispositions d
   where d.lot_id = _lot_id and d.disposition <> 'held_pending_dispute';

  if _grams > _rejected - _final then
    raise exception 'Only % kg of this lot is rejected and still without an outcome',
      trim_scale((_rejected - _final) / 1000.0);
  end if;

  insert into public.rejected_stock_dispositions
    (lot_id, hub_id, commodity_id, disposition, grams, note, client_request_id, created_by)
  values (_lot_id, _lot.hub_id, _lot.commodity_id, _disposition, _grams, btrim(_note),
          _client_request_id, auth.uid());
end;
$$;

revoke all on function
  public.list_rejected_stock(uuid), public.list_rejected_dispositions(uuid, int),
  public.record_rejected_disposition(uuid, uuid, public.rejected_disposition, bigint, text)
from public, anon, authenticated;
grant execute on function
  public.list_rejected_stock(uuid), public.list_rejected_dispositions(uuid, int),
  public.record_rejected_disposition(uuid, uuid, public.rejected_disposition, bigint, text)
to authenticated;

notify pgrst, 'reload schema';
