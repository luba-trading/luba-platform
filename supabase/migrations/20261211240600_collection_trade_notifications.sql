-- =====================================================================
-- Notify on collections and trades
-- =====================================================================
-- The outbox already covered KYC, bank deposits and withdrawals. Two things
-- investors do most often were silent:
--
--   * Collections. The 6-digit release code existed only inside the investor's
--     app session. If the phone was offline, signed out or reinstalled, the code
--     was effectively lost and only staff could recover it. The code now goes
--     out by SMS and email the moment an admin approves the collection.
--
--   * Trades. A trade appeared only as a wallet ledger line. There was no
--     confirmation and no receipt. A buy or sell now sends a confirmation
--     carrying the quantity, the price, the amount and a receipt reference.
--
-- The reference is what makes a "receipt" possible: the journal entry id is not
-- something an investor can quote on the phone. `receipt_ref` below builds a
-- short, unique, human-readable code from the entry (LB-251211-000123) and it is
-- derived, never stored, so nothing has to be backfilled or kept in step.
--
-- Follows the existing pattern exactly: an AFTER trigger on the status change
-- queues the messages in the same transaction as the change, through
-- enqueue_notification(), which is idempotent per event key. A retried action
-- cannot send twice, and a provider outage cannot roll back the trade.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Receipt reference
-- ---------------------------------------------------------------------
-- LB-YYMMDD-NNNNNN: the day the entry was posted (Kampala) and the entry's
-- position for that day. Same entry, same reference, forever.
--
-- The position is ranked on (created_at, id), not created_at alone: now() is
-- fixed for a whole transaction, so two entries posted in one transaction share
-- a timestamp and would otherwise get the same reference.
create or replace function public.receipt_ref(_entry_id uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select 'LB-' || to_char(e.created_at at time zone 'Africa/Kampala', 'YYMMDD') || '-' ||
         lpad((
           select count(*)
           from public.journal_entries x
           where (x.created_at at time zone 'Africa/Kampala')::date
                 = (e.created_at at time zone 'Africa/Kampala')::date
             and (x.created_at, x.id) <= (e.created_at, e.id)
         )::text, 6, '0')
  from public.journal_entries e
  where e.id = _entry_id;
$$;

revoke execute on function public.receipt_ref(uuid) from public, anon;
grant execute on function public.receipt_ref(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Collections
-- ---------------------------------------------------------------------
create or replace function public._notify_collection_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  _name text;
begin
  select name into _name from public.commodities where id = new.commodity_id;

  if old.status = 'requested' and new.status = 'approved' then
    perform public.enqueue_notification(
      new.investor_id,
      'collection_approved',
      jsonb_build_object('commodity', _name,
                         'grams', new.grams,
                         'code', new.collection_code,
                         'preferred_date', new.preferred_date),
      'collection:' || new.id::text || ':approved');

  elsif old.status = 'requested' and new.status = 'rejected' then
    perform public.enqueue_notification(
      new.investor_id,
      'collection_rejected',
      jsonb_build_object('commodity', _name, 'grams', new.grams, 'reason', new.note),
      'collection:' || new.id::text || ':rejected');

  elsif new.status = 'collected' and old.status <> 'collected' then
    perform public.enqueue_notification(
      new.investor_id,
      'collection_released',
      jsonb_build_object('commodity', _name, 'grams', new.grams),
      'collection:' || new.id::text || ':collected');

  elsif new.status = 'locked' and old.status <> 'locked' then
    -- A locked collection means the code was entered wrongly five times. The
    -- investor needs to know why they cannot collect, and to contact support.
    perform public.enqueue_notification(
      new.investor_id,
      'collection_locked',
      jsonb_build_object('commodity', _name, 'grams', new.grams),
      'collection:' || new.id::text || ':locked');
  end if;

  return new;
end;
$$;

create trigger collection_requests_notify
  after update of status on public.collection_requests
  for each row execute function public._notify_collection_change();

-- ---------------------------------------------------------------------
-- 3. Trades
-- ---------------------------------------------------------------------
-- trade_quotes has no status trigger yet; the quote is updated to 'executed' in
-- the same transaction that posts the money and stock, so the notification is
-- queued exactly once, after the ledger is consistent.
create or replace function public._notify_trade_executed()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  _name text;
begin
  if old.status = 'open' and new.status = 'executed' then
    select name into _name from public.commodities where id = new.commodity_id;

    perform public.enqueue_notification(
      new.investor_id,
      case when new.side = 'buy' then 'trade_buy' else 'trade_sell' end,
      jsonb_build_object(
        'commodity', _name,
        'grams', new.grams,
        'price_per_kg_ugx', new.price_per_kg_ugx,
        'gross_ugx', new.gross_ugx,
        'fee_ugx', new.fee_ugx,
        'net_ugx', new.net_ugx,
        'receipt_ref', public.receipt_ref(new.journal_entry_id)),
      'trade:' || new.id::text);
  end if;
  return new;
end;
$$;

create trigger trade_quotes_notify
  after update of status on public.trade_quotes
  for each row execute function public._notify_trade_executed();

-- ---------------------------------------------------------------------
-- 4. A receipt an investor can actually ask for
-- ---------------------------------------------------------------------
-- One row per money movement, readable by the investor it belongs to. This is
-- what the confirmation message and the (still to build) statement both read,
-- so the wording and the reference never drift apart.
create or replace function public.get_my_receipts(_limit integer default 50)
returns table (
  receipt_ref text,
  entry_type  public.journal_entry_type,
  amount_ugx  bigint,          -- what moved for the investor: + in, - out
  memo        text,
  posted_at   timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare _me uuid := auth.uid(); _wallet uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  _wallet := public._wallet_account(_me);

  return query
  select public.receipt_ref(e.id), e.entry_type,
         coalesce(sum(l.credit - l.debit), 0)::bigint, e.memo, e.created_at
  from public.journal_entries e
  join public.journal_lines l on l.entry_id = e.id
  where l.account_id = _wallet
  group by e.id, e.entry_type, e.memo, e.created_at
  having coalesce(sum(l.credit - l.debit), 0) <> 0
  order by e.created_at desc
  limit greatest(1, least(coalesce(_limit, 50), 200));
end;
$$;

revoke execute on function public.get_my_receipts(integer) from public, anon;
grant execute on function public.get_my_receipts(integer) to authenticated;
