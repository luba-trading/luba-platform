-- An investor can change their own phone number
-- =====================================================================
-- An investor's number is captured once, during identity verification, and after that nothing
-- let them change it: authenticated users have no UPDATE on `profiles`, and no function did it.
-- A number that is lost, changed or mistyped therefore stayed wrong, and the text messages the
-- platform sends (deposit credited, withdrawal paid, identity decision, price alerts) went to it.
--
-- `update_my_phone()` changes it, with no approval, because the number is the investor's own.
-- It does not touch anything that money moves through: payout destinations are a separate table
-- with their own cooldown, and a Mobile Money deposit takes the number to pay from when it is
-- started. Because a phone number is also how someone is reached about their money, the change is
-- never silent:
--
--   * a text goes to the OLD number, and an email to the address on the account, saying the
--     number was changed and to what (both masked). That is the message that lets the real owner
--     notice if someone else changed it.
--   * text messages still waiting to be sent to the old number are redirected to the new one,
--     so nothing is lost and nothing keeps going to a number the person no longer has.
--
-- The rules are the ones `submit_kyc()` applies when the number is first captured: a Ugandan
-- number in its local or international form becomes 256…; another country's number needs its
-- country code; and a number already on another account is refused. Only active investors can
-- use it, and a suspended or closed account cannot, because those are stopped on purpose.
--
-- Nothing proves the person owns the new number. That needs a one-time code sent to it, which
-- needs an SMS provider that has been verified end to end. Until then the alert above is the
-- safeguard, and sign-in is by emailed code, so a phone number cannot be used to get into an
-- account.

create or replace function public.update_my_phone(_phone text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  _uid  uuid := auth.uid();
  _p    public.profiles;
  _n    text := regexp_replace(coalesce(_phone, ''), '[^0-9]', '', 'g');
  _mask_old text;
  _mask_new text;
  _key  text := gen_random_uuid()::text;
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.user_roles
                  where user_id = _uid and role in ('investor', 'corporate_investor')) then
    raise exception 'Only investors can change their phone number here' using errcode = 'insufficient_privilege';
  end if;

  select * into _p from public.profiles where id = _uid for update;
  if not found then
    raise exception 'Account not found or inactive';
  end if;
  -- Checked before inactivity, because suspending or closing an account also clears is_active
  -- and the person should be told the real reason.
  if _p.account_status in ('suspended', 'closed') then
    raise exception 'Your account is %, so its phone number cannot be changed. Contact support.', _p.account_status;
  end if;
  if not _p.is_active then
    raise exception 'Account not found or inactive';
  end if;

  if _n ~ '^07[0-9]{8}$' then
    _n := '256' || substr(_n, 2);
  elsif _n ~ '^7[0-9]{8}$' then
    _n := '256' || _n;
  end if;
  if _n !~ '^[1-9][0-9]{8,14}$' or (_n like '256%' and _n !~ '^256[0-9]{9}$') then
    raise exception 'Enter your phone number with its country code, for example +256 772 123456';
  end if;
  if regexp_replace(coalesce(_p.phone, ''), '\D', '', 'g') = _n then
    raise exception 'That is already your number';
  end if;
  if exists (select 1 from public.profiles
              where id <> _uid and phone is not null
                and regexp_replace(phone, '\D', '', 'g') = _n) then
    raise exception 'This phone number is already registered on another account. Contact support.';
  end if;

  begin
    update public.profiles set phone = _n where id = _uid;
  exception when unique_violation then
    raise exception 'This phone number is already registered on another account. Contact support.';
  end;

  -- Texts waiting to go to the old number go to the new one. Done before the alert below is
  -- queued, which must keep going to the old number.
  update public.notification_outbox
     set to_address = _n
   where recipient_id = _uid and channel = 'sms' and status = 'pending';

  _mask_new := repeat('•', greatest(length(_n) - 3, 0)) || right(_n, 3);
  if coalesce(trim(_p.phone), '') <> '' then
    _mask_old := repeat('•', greatest(length(_p.phone) - 3, 0)) || right(_p.phone, 3);
    insert into public.notification_outbox (recipient_id, channel, to_address, template, payload, idempotency_key)
    values (_uid, 'sms', _p.phone, 'phone_changed',
            jsonb_build_object('old_phone', _mask_old, 'new_phone', _mask_new), 'phone_changed:' || _key || ':sms');
  end if;
  if coalesce(trim(_p.email), '') <> '' then
    insert into public.notification_outbox (recipient_id, channel, to_address, template, payload, idempotency_key)
    values (_uid, 'email', _p.email, 'phone_changed',
            jsonb_build_object('old_phone', _mask_old, 'new_phone', _mask_new), 'phone_changed:' || _key || ':email');
  end if;

  return _n;
end;
$$;
revoke all on function public.update_my_phone(text) from public, anon, authenticated;
grant execute on function public.update_my_phone(text) to authenticated;

comment on function public.update_my_phone(text) is
  'An active investor changes their own phone number. Alerts the old number and the email address; redirects waiting texts to the new number.';
