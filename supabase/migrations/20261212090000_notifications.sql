-- Notifications outbox.
--
-- Business events write a row here, in the same transaction as the event.
-- The `dispatch-notifications` edge function (service role) claims pending
-- rows and sends them through the SMS / email providers. Sending is never done
-- inside a money or stock transaction, so a provider outage cannot block or
-- roll back a ledger change.
--
--  * One row per recipient per channel per event (idempotency_key is unique).
--  * Payloads carry only what the message needs (amounts, a review note).
--    No ID numbers, document paths or bank details.
--  * Rows are a work queue, not a ledger: the service role updates their
--    status. Clients can never write them.
--  * Delivery failures retry with backoff, then stop at `failed` for a person
--    to look at. Nothing is silently dropped.

create type public.notification_channel as enum ('sms', 'email');
create type public.notification_status  as enum ('pending', 'sending', 'sent', 'failed');

create table public.notification_outbox (
  id                 uuid primary key default gen_random_uuid(),
  recipient_id       uuid not null references public.profiles (id) on delete restrict,
  channel            public.notification_channel not null,
  to_address         text not null check (length(trim(to_address)) > 0),
  template           text not null check (template ~ '^[a-z][a-z0-9_]*$'),
  payload            jsonb not null default '{}'::jsonb,
  idempotency_key    text not null unique,
  status             public.notification_status not null default 'pending',
  attempts           integer not null default 0 check (attempts >= 0),
  next_attempt_at    timestamptz not null default now(),
  claimed_at         timestamptz,
  sent_at            timestamptz,
  provider_reference text,
  last_error         text,
  created_at         timestamptz not null default now(),
  constraint sent_has_time check ((status = 'sent') = (sent_at is not null))
);

create index notification_outbox_due_idx
  on public.notification_outbox (next_attempt_at) where status = 'pending';
create index notification_outbox_recipient_idx
  on public.notification_outbox (recipient_id, created_at desc);

alter table public.notification_outbox enable row level security;

-- Admins and auditors can read the dispatch log; nobody can write from a client.
create policy notification_outbox_select on public.notification_outbox
  for select to authenticated using (public.can_read_all());

revoke all on public.notification_outbox from anon, authenticated;
grant select on public.notification_outbox to authenticated;

-- Platform setting: how many delivery attempts before a row stays `failed`.
alter table public.platform_settings
  add column notification_max_attempts integer not null default 5
    check (notification_max_attempts between 1 and 20);

-- ---------------------------------------------------------------------
-- Enqueue (internal: called by triggers and other functions, never by a client)
-- ---------------------------------------------------------------------
-- Queues one SMS (if the profile has a phone) and one email (if it has an
-- email). A repeated call with the same event key adds nothing.
create or replace function public.enqueue_notification(
  _recipient_id uuid,
  _template     text,
  _payload      jsonb,
  _event_key    text
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  _p public.profiles;
  _n integer := 0;
begin
  select * into _p from public.profiles where id = _recipient_id;
  if not found then
    return 0;
  end if;

  if coalesce(trim(_p.phone), '') <> '' then
    insert into public.notification_outbox
      (recipient_id, channel, to_address, template, payload, idempotency_key)
    values (_recipient_id, 'sms', _p.phone, _template, coalesce(_payload, '{}'), _event_key || ':sms')
    on conflict (idempotency_key) do nothing;
    if found then _n := _n + 1; end if;
  end if;

  if coalesce(trim(_p.email), '') <> '' then
    insert into public.notification_outbox
      (recipient_id, channel, to_address, template, payload, idempotency_key)
    values (_recipient_id, 'email', _p.email, _template, coalesce(_payload, '{}'), _event_key || ':email')
    on conflict (idempotency_key) do nothing;
    if found then _n := _n + 1; end if;
  end if;

  return _n;
end;
$$;

-- ---------------------------------------------------------------------
-- Dispatcher functions (service role only: called by the edge function)
-- ---------------------------------------------------------------------
-- Takes up to _limit due rows and marks them `sending`. SKIP LOCKED lets two
-- overlapping runs split the work instead of sending the same message twice.
-- A row stuck in `sending` (the function crashed) is taken again after 10 min.
create or replace function public.claim_notifications(_limit integer default 25)
returns setof public.notification_outbox
language plpgsql security definer set search_path = ''
as $$
begin
  return query
  with due as (
    select id from public.notification_outbox
    where (status = 'pending' and next_attempt_at <= now())
       or (status = 'sending' and claimed_at < now() - interval '10 minutes')
    order by next_attempt_at
    limit greatest(1, least(coalesce(_limit, 25), 100))
    for update skip locked
  )
  update public.notification_outbox o
     set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
    from due
   where o.id = due.id
  returning o.*;
end;
$$;

create or replace function public.mark_notification_sent(_id uuid, _provider_reference text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.notification_outbox
     set status = 'sent', sent_at = now(), provider_reference = _provider_reference,
         last_error = null
   where id = _id and status = 'sending';
end;
$$;

-- Retry with backoff (2, 4, 8, 16 ... minutes) until the attempt limit, then `failed`.
create or replace function public.mark_notification_failed(_id uuid, _error text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _max integer;
begin
  select notification_max_attempts into _max from public.platform_settings;
  update public.notification_outbox
     set status = case when attempts >= coalesce(_max, 5) then 'failed'::public.notification_status
                       else 'pending'::public.notification_status end,
         next_attempt_at = now() + (power(2, attempts) * interval '1 minute'),
         last_error = left(coalesce(_error, 'unknown error'), 500)
   where id = _id and status = 'sending';
end;
$$;

revoke execute on function
  public.enqueue_notification(uuid, text, jsonb, text),
  public.claim_notifications(integer),
  public.mark_notification_sent(uuid, text),
  public.mark_notification_failed(uuid, text)
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Event triggers. These leave the existing money and KYC functions untouched:
-- they watch for the status change those functions already make.
-- ---------------------------------------------------------------------
create or replace function public._notify_kyc_decision()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform public.enqueue_notification(
      new.investor_id,
      case when new.status = 'approved' then 'kyc_approved' else 'kyc_rejected' end,
      case when new.status = 'rejected'
           then jsonb_build_object('reason', new.review_note) else '{}'::jsonb end,
      'kyc:' || new.id::text || ':' || new.status::text);
  end if;
  return new;
end;
$$;

create trigger kyc_submissions_notify
  after update of status on public.kyc_submissions
  for each row execute function public._notify_kyc_decision();

create or replace function public._notify_bank_deposit_decision()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status = 'pending' and new.status in ('approved', 'rejected') then
    perform public.enqueue_notification(
      new.investor_id,
      case when new.status = 'approved' then 'deposit_credited' else 'deposit_rejected' end,
      jsonb_build_object('amount_ugx', new.amount_ugx, 'reference', new.bank_reference)
        || case when new.status = 'rejected'
                then jsonb_build_object('reason', new.review_note) else '{}'::jsonb end,
      'bank_deposit:' || new.id::text || ':' || new.status::text);
  end if;
  return new;
end;
$$;

create trigger bank_deposit_requests_notify
  after update of status on public.bank_deposit_requests
  for each row execute function public._notify_bank_deposit_decision();

create or replace function public._notify_withdrawal_outcome()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if old.status <> new.status and new.status in ('paid', 'rejected', 'failed') then
    perform public.enqueue_notification(
      new.investor_id,
      'withdrawal_' || new.status::text,
      jsonb_build_object('amount_ugx', new.amount_ugx),
      'withdrawal:' || new.id::text || ':' || new.status::text);
  end if;
  return new;
end;
$$;

create trigger withdrawal_requests_notify
  after update of status on public.withdrawal_requests
  for each row execute function public._notify_withdrawal_outcome();
