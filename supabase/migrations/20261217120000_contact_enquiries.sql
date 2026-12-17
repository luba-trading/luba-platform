-- Contact page: anyone can send Luba an enquiry, and admins can answer it.
-- =====================================================================
-- Until now `/contact` only scrolled to a banner on the landing page. A farmer,
-- bulk buyer or investor who wanted to ask something had no way to do it except
-- a phone number an admin might not have filled in.
--
-- 1. `contact_enquiries` holds what a visitor sent. Visitors are signed out, so
--    nobody gets table access: a visitor writes only through
--    submit_contact_enquiry(), admins read and act only through functions.
-- 2. `enquiry_replies` is the append-only record of how each enquiry was
--    answered. An email reply is queued in the same transaction through the
--    existing notification outbox; a phone or WhatsApp answer is recorded by the
--    admin who gave it (no SMS provider is wired yet, see providers.ts).
-- 3. The outbox can address an enquirer, who has no login and no profile. The
--    same move as farmers: one more nullable column and the "exactly one
--    addressee" rule widened to three.
--
-- Abuse. The form is open to the internet, so submit_contact_enquiry():
--   * drops anything that fills the hidden `_website` field, silently, so a
--     bot is not told it was caught;
--   * allows 5 per hour per source address (hashed, never stored raw), 3 per
--     hour per email or phone, and 200 per hour in total. The total is a
--     backstop: a flood can fill it and turn real visitors away until the hour
--     passes, but cannot fill the database or the admin queue without limit.
--     Visitors who hit any limit are told to call or WhatsApp instead.

create type public.enquiry_topic  as enum ('farmer_supplier', 'investor', 'bulk_buyer', 'account_support', 'other');
create type public.enquiry_status as enum ('new', 'answered', 'closed');

-- ---------------------------------------------------------------------
-- 1. Enquiries
-- ---------------------------------------------------------------------
create table public.contact_enquiries (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  name        text not null check (char_length(name) between 1 and 120),
  email       text check (email is null or (char_length(email) <= 254 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')),
  phone       text check (phone is null or phone ~ '^\+?[0-9][0-9 ()-]{6,19}$'),
  topic       public.enquiry_topic not null,
  message     text not null check (char_length(message) between 10 and 2000),
  -- Set when the sender was signed in; null for a visitor.
  user_id     uuid references public.profiles (id) on delete restrict,
  status      public.enquiry_status not null default 'new',
  handled_by  uuid references public.profiles (id) on delete restrict,
  handled_at  timestamptz,
  -- SHA-256 of the sender's address, kept only to rate-limit. Not reversible in practice
  -- for a person, and never shown on any screen.
  source_hash text,
  constraint enquiry_has_contact check (email is not null or phone is not null)
);

create index contact_enquiries_status_idx on public.contact_enquiries (status, created_at desc);
create index contact_enquiries_source_idx on public.contact_enquiries (source_hash, created_at) where source_hash is not null;
create index contact_enquiries_email_idx  on public.contact_enquiries (email, created_at) where email is not null;
create index contact_enquiries_phone_idx  on public.contact_enquiries (phone, created_at) where phone is not null;

alter table public.contact_enquiries enable row level security;
revoke all on public.contact_enquiries from anon, authenticated;
grant select, insert, update on public.contact_enquiries to service_role;

-- Enquiries can be closed but never deleted: what was asked, and what Luba answered, stays on record.
create trigger contact_enquiries_no_delete before delete on public.contact_enquiries
  for each row execute function public.forbid_mutation();
create trigger contact_enquiries_no_truncate before truncate on public.contact_enquiries
  for each statement execute function public.forbid_mutation();
create trigger audit_contact_enquiries after insert or update on public.contact_enquiries
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 2. Replies (append-only)
-- ---------------------------------------------------------------------
create table public.enquiry_replies (
  id          uuid primary key default gen_random_uuid(),
  enquiry_id  uuid not null references public.contact_enquiries (id) on delete restrict,
  created_at  timestamptz not null default now(),
  replied_by  uuid not null references public.profiles (id) on delete restrict,
  -- email: queued for sending. phone / whatsapp: the admin says they contacted the person that way.
  via         text not null check (via in ('email', 'phone', 'whatsapp')),
  body        text not null check (char_length(body) between 1 and 2000)
);

create index enquiry_replies_enquiry_idx on public.enquiry_replies (enquiry_id, created_at);

alter table public.enquiry_replies enable row level security;
revoke all on public.enquiry_replies from anon, authenticated;
grant select, insert on public.enquiry_replies to service_role;

create trigger enquiry_replies_no_update_delete before update or delete on public.enquiry_replies
  for each row execute function public.forbid_mutation();
create trigger enquiry_replies_no_truncate before truncate on public.enquiry_replies
  for each statement execute function public.forbid_mutation();
create trigger audit_enquiry_replies after insert on public.enquiry_replies
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 3. The outbox can address an enquirer
-- ---------------------------------------------------------------------
alter table public.notification_outbox
  add column enquiry_id uuid references public.contact_enquiries (id) on delete restrict;

alter table public.notification_outbox drop constraint outbox_one_recipient;
alter table public.notification_outbox
  add constraint outbox_one_recipient
    check (num_nonnulls(recipient_id, farmer_id, enquiry_id) = 1);

-- Carry the enquiry through the problems view so a stuck reply is traceable.
-- Appended last: `create or replace view` cannot reorder existing columns.
create or replace view public.notification_outbox_problems
with (security_invoker = true) as
select id, recipient_id, farmer_id, channel, template, status, attempts,
       next_attempt_at, last_error, created_at, enquiry_id
from public.notification_outbox
where status = 'failed'
   or (status = 'pending' and next_attempt_at < now() - interval '1 hour')
   or (status = 'sending'  and claimed_at  < now() - interval '30 minutes');

-- Same body as 20261215170000, with the enquirer's name as one more fallback so a
-- stuck reply names the person rather than "Recipient".
create or replace function public.list_notification_problems()
returns table (
  id uuid, created_at timestamptz, recipient_name text, channel text,
  template text, status text, attempts integer, max_attempts integer,
  next_attempt_at timestamptz, claimed_at timestamptz,
  last_error text, provider_reference text, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare _max integer;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can view notification problems' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(notification_max_attempts, 5) into _max from public.platform_settings limit 1;
  _max := coalesce(_max, 5);
  return query
  select n.id, n.created_at, coalesce(nullif(trim(p.full_name), ''), f.full_name, e.name, 'Recipient'),
         n.channel::text, n.template, n.status::text, n.attempts, _max,
         n.next_attempt_at, n.claimed_at, n.last_error, n.provider_reference, count(*) over ()
    from public.notification_outbox n
    left join public.profiles p on p.id = n.recipient_id
    left join public.farmers f on f.id = n.farmer_id
    left join public.contact_enquiries e on e.id = n.enquiry_id
   where n.status = 'failed'
      or (n.status = 'pending' and (n.attempts > 0 or n.next_attempt_at < now() - interval '1 hour'))
      or (n.status = 'sending' and n.claimed_at < now() - interval '10 minutes')
   order by case when n.status = 'failed' then 0 when n.status = 'sending' then 1 else 2 end,
            n.created_at desc, n.id
   limit 100;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Sending an enquiry (open to visitors)
-- ---------------------------------------------------------------------
create or replace function public.submit_contact_enquiry(
  _name    text,
  _email   text,
  _phone   text,
  _topic   text,
  _message text,
  _website text default null   -- honeypot: a person never sees this field
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _n       text := btrim(coalesce(_name, ''));
  _e       text := nullif(lower(btrim(coalesce(_email, ''))), '');
  _p       text := nullif(btrim(coalesce(_phone, '')), '');
  _m       text := btrim(coalesce(_message, ''));
  _t       public.enquiry_topic;
  _headers json;
  _ip      text;
  _hash    text;
  _busy    constant text := 'We are receiving a lot of messages right now. Please try again later, or call or WhatsApp us.';
begin
  -- A bot that fills the hidden field is told it worked and nothing is stored.
  if btrim(coalesce(_website, '')) <> '' then
    return;
  end if;

  if char_length(_n) < 1 or char_length(_n) > 120 then
    raise exception 'Please enter your name' using errcode = '22023';
  end if;
  if _e is null and _p is null then
    raise exception 'Please give an email address or a phone number so we can reply' using errcode = '22023';
  end if;
  if _e is not null and (char_length(_e) > 254 or _e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'That email address does not look right' using errcode = '22023';
  end if;
  if _p is not null and _p !~ '^\+?[0-9][0-9 ()-]{6,19}$' then
    raise exception 'That phone number does not look right' using errcode = '22023';
  end if;
  if char_length(_m) < 10 then
    raise exception 'Please write a little more so we can help (at least 10 characters)' using errcode = '22023';
  end if;
  if char_length(_m) > 2000 then
    raise exception 'Your message is too long (2000 characters at most)' using errcode = '22023';
  end if;
  begin
    _t := _topic::public.enquiry_topic;
  exception when invalid_text_representation then
    raise exception 'Please choose what your enquiry is about' using errcode = '22023';
  end;

  -- Where the request came from. PostgREST puts the headers in a setting; outside it
  -- (tests, psql) there is none and the per-address limit is simply skipped.
  begin
    _headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    _headers := null;
  end;
  _ip := nullif(btrim(split_part(coalesce(_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
  _hash := case when _ip is null then null else encode(sha256(convert_to(_ip, 'UTF8')), 'hex') end;

  if (select count(*) from public.contact_enquiries where created_at > now() - interval '1 hour') >= 200 then
    raise exception '%', _busy using errcode = '53400';
  end if;
  if _hash is not null and (select count(*) from public.contact_enquiries
      where source_hash = _hash and created_at > now() - interval '1 hour') >= 5 then
    raise exception '%', _busy using errcode = '53400';
  end if;
  if (select count(*) from public.contact_enquiries
      where created_at > now() - interval '1 hour'
        and ((_e is not null and email = _e) or (_p is not null and phone = _p))) >= 3 then
    raise exception '%', _busy using errcode = '53400';
  end if;

  insert into public.contact_enquiries (name, email, phone, topic, message, user_id, source_hash)
  values (_n, _e, _p, _t, _m, auth.uid(), _hash);
end;
$$;

revoke all on function public.submit_contact_enquiry(text, text, text, text, text, text) from public;
grant execute on function public.submit_contact_enquiry(text, text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Reading and answering (platform admins)
-- ---------------------------------------------------------------------
create or replace function public.list_contact_enquiries(_status text default null)
returns table (
  id uuid, created_at timestamptz, name text, email text, phone text, topic text,
  message text, status text, from_member boolean, handled_by_name text, handled_at timestamptz,
  replies jsonb
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can read enquiries' using errcode = 'insufficient_privilege';
  end if;
  if _status is not null and _status not in ('new', 'answered', 'closed') then
    raise exception 'Unknown status %', _status using errcode = '22023';
  end if;
  return query
  select e.id, e.created_at, e.name, e.email, e.phone, e.topic::text, e.message, e.status::text,
         e.user_id is not null,
         coalesce(nullif(btrim(h.full_name), ''), case when e.handled_by is not null then 'Admin' end),
         e.handled_at,
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'id', r.id, 'created_at', r.created_at, 'via', r.via, 'body', r.body,
                    'by', coalesce(nullif(btrim(rp.full_name), ''), 'Admin')) order by r.created_at)
             from public.enquiry_replies r
             left join public.profiles rp on rp.id = r.replied_by
            where r.enquiry_id = e.id), '[]'::jsonb)
    from public.contact_enquiries e
    left join public.profiles h on h.id = e.handled_by
   where _status is null or e.status::text = _status
   order by e.created_at desc, e.id
   limit 200;
end;
$$;
revoke all on function public.list_contact_enquiries(text) from public, anon, authenticated;
grant execute on function public.list_contact_enquiries(text) to authenticated;

-- For the badge on the admin navigation: enquiries nobody has answered yet.
create or replace function public.count_new_contact_enquiries()
returns integer
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can read enquiries' using errcode = 'insufficient_privilege';
  end if;
  return (select count(*)::integer from public.contact_enquiries where status = 'new');
end;
$$;
revoke all on function public.count_new_contact_enquiries() from public, anon, authenticated;
grant execute on function public.count_new_contact_enquiries() to authenticated;

-- Records an answer. By email it is queued in the same transaction, so a retried
-- click cannot send two (the outbox key is the reply's own id). By phone or
-- WhatsApp the admin has already spoken to the person and is writing down what they said.
create or replace function public.reply_to_contact_enquiry(
  _enquiry_id uuid, _body text, _via text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _e     public.contact_enquiries;
  _b     text := btrim(coalesce(_body, ''));
  _reply uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can answer enquiries' using errcode = 'insufficient_privilege';
  end if;
  if _via is null or _via not in ('email', 'phone', 'whatsapp') then
    raise exception 'Choose how you are answering' using errcode = '22023';
  end if;
  if char_length(_b) < 1 or char_length(_b) > 2000 then
    raise exception 'Write the reply (2000 characters at most)' using errcode = '22023';
  end if;

  select * into _e from public.contact_enquiries where id = _enquiry_id for update;
  if not found then
    raise exception 'Enquiry not found' using errcode = 'P0002';
  end if;
  if _e.status = 'closed' then
    raise exception 'This enquiry is closed. Reopen it to answer.' using errcode = '55000';
  end if;
  if _via = 'email' and _e.email is null then
    raise exception 'This enquiry has no email address. Answer by phone or WhatsApp and record it.' using errcode = '22023';
  end if;
  if _via in ('phone', 'whatsapp') and _e.phone is null then
    raise exception 'This enquiry has no phone number. Answer by email.' using errcode = '22023';
  end if;

  insert into public.enquiry_replies (enquiry_id, replied_by, via, body)
  values (_e.id, auth.uid(), _via, _b)
  returning id into _reply;

  if _via = 'email' then
    insert into public.notification_outbox (enquiry_id, channel, to_address, template, payload, idempotency_key)
    values (_e.id, 'email', _e.email, 'enquiry_reply',
            jsonb_build_object('name', _e.name, 'reply', _b, 'original', left(_e.message, 500)),
            'enquiry_reply:' || _reply::text);
  end if;

  update public.contact_enquiries
     set status = 'answered', handled_by = auth.uid(), handled_at = now()
   where id = _e.id;

  return _reply;
end;
$$;
revoke all on function public.reply_to_contact_enquiry(uuid, text, text) from public, anon, authenticated;
grant execute on function public.reply_to_contact_enquiry(uuid, text, text) to authenticated;

-- Close an enquiry that needs no answer (spam, a duplicate, handled elsewhere), or reopen one.
-- Reopening goes back to `answered` when it already has replies, otherwise `new`.
create or replace function public.set_contact_enquiry_status(_enquiry_id uuid, _status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _e public.contact_enquiries;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can change enquiries' using errcode = 'insufficient_privilege';
  end if;
  if _status is null or _status not in ('closed', 'open') then
    raise exception 'Status must be closed or open' using errcode = '22023';
  end if;

  select * into _e from public.contact_enquiries where id = _enquiry_id for update;
  if not found then
    raise exception 'Enquiry not found' using errcode = 'P0002';
  end if;

  update public.contact_enquiries
     set status = case
           when _status = 'closed' then 'closed'::public.enquiry_status
           when exists (select 1 from public.enquiry_replies r where r.enquiry_id = _e.id) then 'answered'::public.enquiry_status
           else 'new'::public.enquiry_status end,
         handled_by = auth.uid(), handled_at = now()
   where id = _e.id;
end;
$$;
revoke all on function public.set_contact_enquiry_status(uuid, text) from public, anon, authenticated;
grant execute on function public.set_contact_enquiry_status(uuid, text) to authenticated;