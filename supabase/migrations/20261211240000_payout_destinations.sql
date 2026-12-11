-- =====================================================================
-- Luba Commodity Trading Platform: Saved payout destinations
--
-- Until now an investor typed the Mobile Money number or bank account into
-- every withdrawal request. Anyone who got into an account could point a
-- withdrawal at their own number, and the only check was an admin
-- comparing names by eye. Now:
--
--  * An investor saves a destination once (add_payout_destination).
--  * A new destination can't be used for a withdrawal until a cooldown has
--    passed, so a hijacked account can't add a number and drain the
--    wallet in one sitting. The cooldown also gives the real owner time to
--    notice and the admins time to react.
--  * request_withdrawal takes a destination id instead of free text. The
--    destination details are still copied onto the withdrawal, so a later
--    removal never changes what an old request paid.
--
-- ASSUMPTIONS (configurable in platform_settings, pending client
-- confirmation): 24 hour cooldown, at most 5 saved destinations.
-- The account name is not forced to match the KYC name; admins still see a
-- warning on the queue when it differs (Withdrawals screen).
--
-- The old request_withdrawal(uuid, bigint, withdrawal_method, text x5)
-- is dropped: leaving it would keep the free-text path open.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column payout_destination_cooldown_hours integer not null default 24
    check (payout_destination_cooldown_hours between 0 and 720),
  add column payout_destination_max            integer not null default 5
    check (payout_destination_max between 1 and 20);

-- ---------------------------------------------------------------------
-- 2. Saved destinations (soft-removed, never deleted)
-- ---------------------------------------------------------------------
create table public.payout_destinations (
  id                   uuid primary key default gen_random_uuid(),
  investor_id          uuid not null references public.profiles (id) on delete restrict,
  client_request_id    uuid not null,            -- idempotency: one per submit attempt
  method               public.withdrawal_method not null,
  momo_network         text check (momo_network in ('MTN', 'AIRTEL')),
  momo_number          text check (momo_number ~ '^2567[0-9]{8}$'),
  bank_name            text,
  bank_account_name    text,
  bank_account_number  text,
  usable_from          timestamptz not null,
  removed_at           timestamptz,
  created_at           timestamptz not null default now(),
  constraint payout_destination_client_request_uq unique (investor_id, client_request_id),
  constraint payout_destination_matches_method check (
    (method = 'mobile_money' and momo_network is not null and momo_number is not null
       and bank_name is null and bank_account_name is null and bank_account_number is null)
    or
    (method = 'bank' and bank_name is not null and bank_account_name is not null
       and bank_account_number is not null and momo_network is null and momo_number is null)
  )
);

-- The same destination can't be saved twice while it is active.
create unique index payout_destination_active_uq on public.payout_destinations (
  investor_id, method, coalesce(momo_number, lower(bank_name) || '|' || bank_account_number)
) where removed_at is null;

create index payout_destinations_investor_idx on public.payout_destinations (investor_id, created_at desc);

-- The only change a row may ever get is being marked removed.
create or replace function public.payout_destination_guard()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if old.removed_at is not null
     or new.removed_at is null
     or (to_jsonb(new) - 'removed_at') <> (to_jsonb(old) - 'removed_at') then
    raise exception 'Saved payout destinations can only be removed, not changed';
  end if;
  return new;
end;
$$;

create trigger payout_destinations_guard before update on public.payout_destinations
  for each row execute function public.payout_destination_guard();
create trigger payout_destinations_no_delete before delete on public.payout_destinations
  for each row execute function public.forbid_mutation();
create trigger payout_destinations_no_truncate before truncate on public.payout_destinations
  for each statement execute function public.forbid_mutation();
create trigger audit_payout_destinations after insert or update on public.payout_destinations
  for each row execute function public.audit_row_change();

alter table public.payout_destinations enable row level security;
create policy payout_destinations_select on public.payout_destinations for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
revoke insert, update, delete, truncate on public.payout_destinations from anon, authenticated;
revoke all on public.payout_destinations from anon;

-- Withdrawals remember which saved destination they used (null for requests
-- made before this migration, which carried free-text details).
alter table public.withdrawal_requests
  add column destination_id uuid references public.payout_destinations (id);

-- ---------------------------------------------------------------------
-- 3. Save and remove
-- ---------------------------------------------------------------------
create or replace function public.add_payout_destination(
  _client_request_id    uuid,
  _method               public.withdrawal_method,
  _momo_network         text default null,
  _momo_number          text default null,
  _bank_name            text default null,
  _bank_account_name    text default null,
  _bank_account_number  text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _uid     uuid := auth.uid();
  _s       public.platform_settings;
  _id      uuid;
  _digits  text;
  _msisdn  text;
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  select id into _id from public.payout_destinations
   where investor_id = _uid and client_request_id = _client_request_id;
  if found then
    return _id;   -- double-click / retry
  end if;

  -- Serialise this investor's saves so the count limit holds under concurrency.
  perform 1 from public.profiles where id = _uid for update;
  if not exists (select 1 from public.profiles where id = _uid and is_active and kyc_status = 'approved') then
    raise exception 'Your account must be KYC-approved before saving a payout destination';
  end if;

  select * into _s from public.platform_settings;
  if (select count(*) from public.payout_destinations
       where investor_id = _uid and removed_at is null) >= _s.payout_destination_max then
    raise exception 'You can save up to % payout destinations. Remove one first.', _s.payout_destination_max;
  end if;

  if _method = 'mobile_money' then
    if upper(coalesce(_momo_network, '')) not in ('MTN', 'AIRTEL') then
      raise exception 'Choose MTN or Airtel';
    end if;
    _digits := regexp_replace(coalesce(_momo_number, ''), '[^0-9]', '', 'g');
    _msisdn := case
      when _digits ~ '^07[0-9]{8}$'   then '256' || substr(_digits, 2)
      when _digits ~ '^2567[0-9]{8}$' then _digits
    end;
    if _msisdn is null then
      raise exception 'Enter a Ugandan mobile number, for example 0772 123456';
    end if;
  elsif _method = 'bank' then
    if coalesce(trim(_bank_name), '') = '' or coalesce(trim(_bank_account_name), '') = ''
       or coalesce(trim(_bank_account_number), '') = '' then
      raise exception 'Enter the bank, account name and account number';
    end if;
  else
    raise exception 'Choose Mobile Money or bank';
  end if;

  insert into public.payout_destinations (
    investor_id, client_request_id, method, momo_network, momo_number,
    bank_name, bank_account_name, bank_account_number, usable_from)
  values (
    _uid, _client_request_id, _method,
    case when _method = 'mobile_money' then upper(_momo_network) end,
    _msisdn,
    case when _method = 'bank' then trim(_bank_name) end,
    case when _method = 'bank' then trim(_bank_account_name) end,
    case when _method = 'bank' then regexp_replace(trim(_bank_account_number), '\s+', '', 'g') end,
    now() + make_interval(hours => _s.payout_destination_cooldown_hours))
  returning id into _id;

  return _id;
exception
  when unique_violation then
    -- the same request id raced us, or this destination is already saved
    select id into _id from public.payout_destinations
     where investor_id = _uid and client_request_id = _client_request_id;
    if _id is null then
      raise exception 'You have already saved this destination';
    end if;
    return _id;
end;
$$;

create or replace function public.remove_payout_destination(_destination_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _uid uuid := auth.uid();
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  -- Withdrawals already requested keep their own copy of the details.
  update public.payout_destinations
     set removed_at = now()
   where id = _destination_id and investor_id = _uid and removed_at is null;
  if not found then
    raise exception 'Payout destination not found';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Withdrawals now use a saved destination
-- ---------------------------------------------------------------------
drop function public.request_withdrawal(
  uuid, bigint, public.withdrawal_method, text, text, text, text, text);

create or replace function public.request_withdrawal(
  _client_request_id  uuid,
  _amount_ugx         bigint,
  _destination_id     uuid
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _uid     uuid := auth.uid();
  _s       public.platform_settings;
  _d       public.payout_destinations;
  _id      uuid;
  _wallet  uuid;
  _entry   uuid;
begin
  if _uid is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  select id into _id from public.withdrawal_requests
   where investor_id = _uid and client_request_id = _client_request_id;
  if found then
    return _id;   -- double-click / retry
  end if;

  if not exists (select 1 from public.profiles where id = _uid and is_active and kyc_status = 'approved') then
    raise exception 'Your account must be KYC-approved before withdrawing';
  end if;

  select * into _s from public.platform_settings;
  if not _s.withdrawals_enabled then
    raise exception 'Withdrawals are temporarily paused';
  end if;
  if _amount_ugx is null or _amount_ugx < _s.withdrawal_min_ugx then
    raise exception 'The minimum withdrawal is UGX %', _s.withdrawal_min_ugx;
  end if;
  if _amount_ugx > _s.withdrawal_max_ugx then
    raise exception 'The maximum withdrawal is UGX % per request', _s.withdrawal_max_ugx;
  end if;

  select * into _d from public.payout_destinations
   where id = _destination_id and investor_id = _uid and removed_at is null;
  if not found then
    raise exception 'Choose one of your saved payout destinations';
  end if;
  if _d.usable_from > now() then
    raise exception 'This destination can be used from % (Kampala time)',
      to_char(_d.usable_from at time zone 'Africa/Kampala', 'DD Mon HH24:MI');
  end if;

  _wallet := public._wallet_account(_uid);
  if _wallet is null then
    raise exception 'No wallet on this account';
  end if;

  -- Same lock as trades: concurrent spends from one wallet are serialised.
  perform 1 from public.money_accounts where id = _wallet for update;
  if public._account_balance(_wallet) < _amount_ugx + _s.withdrawal_fee_ugx then
    raise exception 'Insufficient wallet balance';
  end if;

  _id := gen_random_uuid();

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values ('withdrawal', _id::text, 'withdrawal-hold:' || _id,
          'Withdrawal to ' || case when _d.method = 'bank' then 'bank' else 'Mobile Money' end
            || ' (awaiting payout)', _uid)
  returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, _wallet, _amount_ugx + _s.withdrawal_fee_ugx, 0),
    (_entry, public._system_account('withdrawal_payable'), 0, _amount_ugx + _s.withdrawal_fee_ugx);

  insert into public.withdrawal_requests (
    id, investor_id, client_request_id, amount_ugx, fee_ugx, method,
    momo_network, momo_number, bank_name, bank_account_name, bank_account_number,
    destination_id, needs_second_approval, hold_entry_id)
  values (
    _id, _uid, _client_request_id, _amount_ugx, _s.withdrawal_fee_ugx, _d.method,
    _d.momo_network, _d.momo_number, _d.bank_name, _d.bank_account_name, _d.bank_account_number,
    _d.id, _amount_ugx >= _s.withdrawal_second_approval_ugx, _entry);

  return _id;
exception
  when unique_violation then
    -- a concurrent submit with the same client id won the race
    select id into _id from public.withdrawal_requests
     where investor_id = _uid and client_request_id = _client_request_id;
    if _id is null then raise; end if;
    return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.add_payout_destination(uuid, public.withdrawal_method, text, text, text, text, text),
  public.remove_payout_destination(uuid),
  public.request_withdrawal(uuid, bigint, uuid)
from public, anon;

grant execute on function
  public.add_payout_destination(uuid, public.withdrawal_method, text, text, text, text, text),
  public.remove_payout_destination(uuid),
  public.request_withdrawal(uuid, bigint, uuid)
to authenticated;
