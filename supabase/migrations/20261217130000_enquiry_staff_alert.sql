-- Email the staff when someone sends an enquiry.
-- =====================================================================
-- 20261217120000 stored enquiries and showed a badge, but an admin only found out by opening
-- the screen. Now every active platform admin with an email address is emailed as it arrives
-- (template `enquiry_received`), queued in the same transaction as the enquiry.
--
--  * The email names the sender, the topic and the first 200 characters, and points to
--    Admin > People > Enquiries. It has no phone number or email address of the sender.
--  * Only the first 20 enquiries in an hour send an alert. A flood (the form allows up to 200
--    an hour) would otherwise send every admin 200 emails; the badge still counts them all.
--  * Rejected enquiries (invalid, rate-limited, or caught by the hidden field) send nothing.
--
-- Body identical to 20261217120000 apart from the alert; CREATE OR REPLACE keeps the grants.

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
  _id      uuid;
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
  values (_n, _e, _p, _t, _m, auth.uid(), _hash)
  returning id into _id;

  -- Tell the staff. One email to every active platform admin who has an address, queued in
  -- this transaction so an enquiry is never stored without its alert. Email only: there is
  -- no SMS provider, and the alert carries no contact details, just enough to open the screen.
  -- During a flood only the first 20 an hour send one; the badge still counts every enquiry.
  if (select count(*) from public.contact_enquiries where created_at > now() - interval '1 hour') <= 20 then
    insert into public.notification_outbox
      (recipient_id, channel, to_address, template, payload, idempotency_key)
    select p.id, 'email'::public.notification_channel, p.email, 'enquiry_received',
           jsonb_build_object('name', _n, 'topic', _t::text, 'preview', left(_m, 200)),
           'enquiry_received:' || _id::text || ':' || p.id::text
      from public.profiles p
      join public.user_roles ur on ur.user_id = p.id and ur.role = 'platform_admin'
     where p.is_active
       and coalesce(trim(p.email), '') <> ''
    on conflict (idempotency_key) do nothing;
  end if;
end;
$$;
