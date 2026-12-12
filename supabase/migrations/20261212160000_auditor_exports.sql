-- Auditor/regulator exports (proposal §3/§7, Module 7)
-- =====================================================
-- Adds read-only report functions for a full transaction log and notification
-- dispatch history. Accessible to admins and auditors (can_read_all()).
-- No data is mutated.

-- ---------------------------------------------------------------------
-- 1. Full transaction log (exportable for regulators / audit)
-- ---------------------------------------------------------------------
-- Flattened journal lines with entry context. This is the money truth: every
-- debit/credit that affected any account, in the period.
create or replace function public.report_transaction_log(_from date, _to date)
returns table (
  line_id          bigint,
  entry_id         uuid,
  created_at       timestamptz,
  entry_type       text,
  reference        text,
  memo             text,
  account_type     text,
  owner_name       text,
  owner_email      text,
  debit_ugx        bigint,
  credit_ugx       bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select
    l.id,
    e.id,
    e.created_at,
    e.entry_type::text,
    e.reference,
    e.memo,
    a.account_type::text,
    coalesce(nullif(trim(p.full_name), ''), p.email, f.full_name, a.name) as owner_name,
    p.email as owner_email,
    l.debit,
    l.credit
  from public.journal_lines l
  join public.journal_entries e on e.id = l.entry_id
  join public.money_accounts a on a.id = l.account_id
  left join public.profiles p on p.id = a.owner_id
  left join public.farmers f on f.id = a.farmer_id
  where e.created_at <@ _w
  order by e.created_at desc, e.id, l.id;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Notification dispatch log (Module 7)
-- ---------------------------------------------------------------------
create or replace function public.report_notification_dispatch(_from date, _to date)
returns table (
  id                 uuid,
  created_at         timestamptz,
  recipient_name     text,
  recipient_contact  text,
  channel            text,
  template           text,
  status             text,
  attempts           integer,
  sent_at            timestamptz,
  last_error         text,
  provider_reference text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select
    n.id,
    n.created_at,
    coalesce(nullif(trim(p.full_name), ''), p.email, f.full_name, 'Recipient') as recipient_name,
    n.to_address as recipient_contact,
    n.channel::text,
    n.template,
    n.status::text,
    n.attempts,
    n.sent_at,
    n.last_error,
    n.provider_reference
  from public.notification_outbox n
  left join public.profiles p on p.id = n.recipient_id
  left join public.farmers f on f.id = n.farmer_id
  where n.created_at <@ _w
  order by n.created_at desc, n.id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Bulk offer report (Module 7 / bulk buyer history)
-- ---------------------------------------------------------------------
create or replace function public.report_bulk_offers(_from date, _to date)
returns table (
  id                 uuid,
  created_at         timestamptz,
  status             text,
  buyer_name         text,
  buyer_email        text,
  commodity_name     text,
  hub_name           text,
  quantity_grams     bigint,
  offered_price_per_kg_ugx bigint,
  notes              text,
  admin_note         text,
  decided_at         timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select o.id, o.created_at, o.status::text,
         coalesce(nullif(trim(p.full_name), ''), p.email, 'Buyer'),
         p.email,
         c.name, h.name,
         o.quantity_grams, o.offered_price_per_kg_ugx,
         o.notes, o.admin_note, o.decided_at
    from public.bulk_purchase_offers o
    join public.profiles p on p.id = o.buyer_id
    join public.commodities c on c.id = o.commodity_id
    left join public.hubs h on h.id = o.hub_id
   where o.created_at <@ _w
   order by o.created_at desc;
end;
$$;

revoke execute on function
  public.report_transaction_log(date, date),
  public.report_notification_dispatch(date, date),
  public.report_bulk_offers(date, date)
from public, anon;

grant execute on function
  public.report_transaction_log(date, date),
  public.report_notification_dispatch(date, date),
  public.report_bulk_offers(date, date)
to authenticated;
