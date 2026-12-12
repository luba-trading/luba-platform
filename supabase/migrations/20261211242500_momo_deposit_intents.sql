-- Mobile Money deposits that start at the investor, not at the webhook
-- =====================================================================
-- `confirm_momo_deposit()` already credits a wallet, and has done since the
-- foundation: it is idempotent on the provider reference, so a callback can be
-- retried and money is only ever credited once. What was missing is the other half.
--
-- Today money only arrives if a provider webhook fires and something maps the
-- callback to an investor. If that mapping is wrong, or the callback never comes,
-- the investor's money is at the aggregator and the platform has no row saying it
-- was ever expected — there is nothing to reconcile against and nobody to call.
--
-- So this file adds the *intent*: the investor says "I am sending 50,000 from this
-- number", gets a reference to quote, and the webhook then matches the money to
-- something that was already expected. Two consequences worth stating:
--
-- 1. A callback for a deposit nobody expected lands in `unmatched_momo_deposits`
--    instead of being dropped or, worse, credited to a guess. That queue is the
--    reconciliation work, and it is a screen rather than a database query.
-- 2. The reference is derived from the intent, so a wrong amount is a mismatch an
--    admin resolves by hand — not a silent credit for the wrong figure.
--
-- What this deliberately does NOT do: call the provider. Collecting money by
-- Mobile Money requires an account with an aggregator and a decision about which
-- one (§5), and a database cannot take that decision. `initiate_momo_deposit()`
-- records the intent and hands back the reference; sending the STK push or
-- displaying the pay-to number is the integration's job.

-- ---------------------------------------------------------------------
-- 1. Types
-- ---------------------------------------------------------------------
create type public.momo_deposit_status as enum
  ('awaiting_payment', 'paid', 'expired', 'cancelled');

-- A callback that did not match any intent. Kept rather than rejected: the money
-- is real, it is at the aggregator, and somebody has to decide where it belongs.
create type public.unmatched_deposit_status as enum ('open', 'resolved');

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
create sequence public.momo_deposit_reference_seq;

create table public.momo_deposit_intents (
  id                uuid primary key default gen_random_uuid(),
  client_request_id uuid not null,
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  amount_ugx        bigint not null check (amount_ugx > 0),
  -- Where the money is coming from. The aggregator reports the paying number, so
  -- storing it is what lets a callback be matched by number as well as reference.
  momo_network      text not null check (momo_network in ('MTN', 'AIRTEL')),
  momo_number       text not null check (momo_number ~ '^256[0-9]{9}$'),
  -- What the investor quotes. Short enough to read down a phone line.
  reference         text not null unique,
  status            public.momo_deposit_status not null default 'awaiting_payment',
  expires_at        timestamptz not null,
  journal_entry_id  uuid references public.journal_entries (id) on delete restrict,
  matched_at        timestamptz,
  created_at        timestamptz not null default now(),
  unique (investor_id, client_request_id),
  constraint paid_has_entry check ((status = 'paid') = (journal_entry_id is not null))
);
create index momo_deposit_intents_open_idx
  on public.momo_deposit_intents (expires_at) where status = 'awaiting_payment';
create index momo_deposit_intents_number_idx
  on public.momo_deposit_intents (momo_number, created_at desc);

create table public.unmatched_momo_deposits (
  id                uuid primary key default gen_random_uuid(),
  provider          text not null,
  provider_reference text not null,
  amount_ugx        bigint not null check (amount_ugx > 0),
  payer_number      text,
  payer_name        text,
  -- Why it did not match, in words an admin can act on. A bare "no match" tells
  -- nobody whether to refund, credit someone, or look for a typo.
  reason            text not null,
  status            public.unmatched_deposit_status not null default 'open',
  resolved_by       uuid references public.profiles (id) on delete restrict,
  resolved_at       timestamptz,
  resolution_note   text,
  journal_entry_id  uuid references public.journal_entries (id) on delete restrict,
  created_at        timestamptz not null default now(),
  -- The same callback arriving twice must not fill the queue with duplicates.
  unique (provider, provider_reference)
);
create index unmatched_momo_deposits_open_idx
  on public.unmatched_momo_deposits (created_at) where status = 'open';

alter table public.momo_deposit_intents     enable row level security;
alter table public.unmatched_momo_deposits  enable row level security;

-- An investor sees their own intents. The unmatched queue is staff-only: it
-- contains other people's phone numbers.
create policy momo_deposit_intents_select on public.momo_deposit_intents
  for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
create policy unmatched_momo_deposits_select on public.unmatched_momo_deposits
  for select to authenticated using (public.can_read_all());

revoke insert, update, delete, truncate
  on public.momo_deposit_intents, public.unmatched_momo_deposits from anon, authenticated;
revoke all on public.momo_deposit_intents, public.unmatched_momo_deposits from anon;
-- The sequence is read through functions, never by a client.
revoke all on sequence public.momo_deposit_reference_seq from anon, authenticated;

create trigger momo_deposit_intents_no_delete before delete on public.momo_deposit_intents
  for each row execute function public.forbid_mutation();
create trigger unmatched_momo_deposits_no_delete before delete on public.unmatched_momo_deposits
  for each row execute function public.forbid_mutation();
create trigger audit_momo_deposit_intents after insert or update on public.momo_deposit_intents
  for each row execute function public.audit_row_change();
create trigger audit_unmatched_momo_deposits after insert or update on public.unmatched_momo_deposits
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 3. Settings
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column momo_deposit_min_ugx bigint not null default 1000
    check (momo_deposit_min_ugx > 0),
  add column momo_deposit_max_ugx bigint not null default 5000000
    check (momo_deposit_max_ugx > 0),
  add column momo_deposit_intent_minutes integer not null default 60
    check (momo_deposit_intent_minutes between 5 and 1440),
  add column deposits_enabled boolean not null default true;

create or replace function public.update_platform_settings(
  _changes jsonb,
  _note    text default null
) returns public.platform_settings
language plpgsql security definer set search_path = '' as $$
declare
  _allowed constant text[] := array[
    'trade_fee_ugx', 'quote_ttl_seconds', 'min_trade_grams',
    'buying_enabled', 'selling_enabled', 'price_window_minutes',
    'withdrawals_enabled', 'withdrawal_fee_ugx', 'withdrawal_min_ugx',
    'withdrawal_max_ugx', 'withdrawal_second_approval_ugx',
    'payout_destination_cooldown_hours', 'payout_destination_max',
    'notification_max_attempts',
    'storage_loss_bps_per_month', 'storage_charges_enabled',
    'cost_release_policy', 'opening_cost_recorded',
    'buyback_fee_bps', 'buyback_conditional_max_days', 'buybacks_enabled',
    'marketplace_fee_bps', 'marketplace_listing_days', 'marketplace_enabled',
    'momo_deposit_min_ugx', 'momo_deposit_max_ugx', 'momo_deposit_intent_minutes',
    'deposits_enabled'
  ];
  _key   text;
  _row   public.platform_settings;
begin
  if not public.is_admin() then
    raise exception 'Only a platform admin can change platform settings'
      using errcode = 'insufficient_privilege';
  end if;
  if _changes is null or _changes = '{}'::jsonb then
    raise exception 'No settings were given';
  end if;

  for _key in select jsonb_object_keys(_changes) loop
    if not (_key = any (_allowed)) then
      raise exception 'Unknown setting: %', _key using errcode = 'invalid_parameter_value';
    end if;
  end loop;

  perform set_config('luba.settings_note', coalesce(trim(_note), ''), true);

  execute format(
    'update public.platform_settings set %s, updated_at = now(), updated_by = auth.uid()'
    || ' where id returning *',
    (select string_agg(format('%I = (($1 ->> %L))::%s', k,
                             k,
                             (select format_type(a.atttypid, a.atttypmod)
                              from pg_attribute a
                              where a.attrelid = 'public.platform_settings'::regclass
                                and a.attname = k)),
                       ', ')
     from jsonb_object_keys(_changes) k)
  ) into _row using _changes;

  perform set_config('luba.settings_note', '', true);
  return _row;
end;
$$;

revoke execute on function public.update_platform_settings(jsonb, text) from public, anon;
grant  execute on function public.update_platform_settings(jsonb, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. The investor starts a deposit
-- ---------------------------------------------------------------------
create or replace function public.initiate_momo_deposit(
  _client_request_id uuid,
  _amount_ugx        bigint,
  _momo_network      text,
  _momo_number       text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me    uuid := auth.uid();
  _s     public.platform_settings;
  _num   text;
  _id    uuid;
  _ref   text;
  _open  bigint;
begin
  perform public._assert_can_trade(_me);

  select * into _s from public.platform_settings where id;
  if not coalesce(_s.deposits_enabled, true) then
    raise exception 'Deposits are not available at the moment';
  end if;

  select id into _id from public.momo_deposit_intents
   where investor_id = _me and client_request_id = _client_request_id;
  if found then
    return _id;   -- retry
  end if;

  if _amount_ugx is null or _amount_ugx < _s.momo_deposit_min_ugx then
    raise exception 'The smallest deposit is %', _s.momo_deposit_min_ugx;
  end if;
  if _amount_ugx > _s.momo_deposit_max_ugx then
    raise exception 'The largest single deposit is %. Split a larger amount into several deposits',
      _s.momo_deposit_max_ugx;
  end if;
  if _momo_network not in ('MTN', 'AIRTEL') then
    raise exception 'Choose MTN or Airtel';
  end if;

  -- Normalise to the 2567… form everything else in the schema stores, so a
  -- callback matching on the number has one shape to compare.
  _num := regexp_replace(coalesce(_momo_number, ''), '[^0-9+]', '', 'g');
  if _num like '+%' then
    _num := substr(_num, 2);
  end if;
  if _num like '0%' then
    _num := '256' || substr(_num, 2);
  end if;
  if _num !~ '^256[0-9]{9}$' then
    raise exception 'That is not a Ugandan Mobile Money number';
  end if;
  if (left(_num, 4) = '2567' and _momo_network = 'AIRTEL')
     or (left(_num, 5) = '25675' and _momo_network = 'MTN') then
    raise exception 'That number does not look like a % number', _momo_network;
  end if;

  -- One deposit at a time. Several outstanding intents is how an investor ends up
  -- paying twice for the same top-up and asking for one of them back.
  select count(*) into _open
    from public.momo_deposit_intents
   where investor_id = _me and status = 'awaiting_payment' and expires_at > now();
  if _open > 0 then
    raise exception 'You already have a deposit waiting. Pay for it or cancel it before starting another';
  end if;

  _ref := 'LB' || to_char(now() at time zone 'Africa/Kampala', 'YYMMDD')
          || lpad(nextval('public.momo_deposit_reference_seq')::text, 5, '0');

  insert into public.momo_deposit_intents
    (client_request_id, investor_id, amount_ugx, momo_network, momo_number, reference, expires_at)
  values
    (_client_request_id, _me, _amount_ugx, _momo_network, _num, _ref,
     now() + make_interval(mins => coalesce(_s.momo_deposit_intent_minutes, 60)))
  returning id into _id;

  return _id;
end;
$$;

create or replace function public.cancel_momo_deposit(_intent_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _i  public.momo_deposit_intents;
begin
  select * into _i from public.momo_deposit_intents where id = _intent_id for update;
  if not found or _i.investor_id <> _me then
    raise exception 'Deposit not found';
  end if;
  if _i.status <> 'awaiting_payment' then
    raise exception 'That deposit is %', _i.status;
  end if;
  -- Cancelling does not undo a payment already made. If the money has left the
  -- phone the aggregator callback will still arrive, and it lands in the unmatched
  -- queue with the reason spelled out rather than vanishing.
  update public.momo_deposit_intents set status = 'cancelled' where id = _i.id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Matching a callback
-- ---------------------------------------------------------------------
-- The single place a heard-about deposit turns into a credit. Called from the
-- provider webhook with the service role; never reachable by a client.
create or replace function public.reconcile_momo_deposit(
  _provider            text,
  _provider_reference  text,
  _amount_ugx          bigint,
  _payer_number        text default null,
  _payer_name          text default null,
  _quoted_reference    text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _i        public.momo_deposit_intents;
  _num      text;
  _waiting  bigint;
  _intent   uuid;
  _reason   text;
  _unm      uuid;
  _entry    uuid;
  _key      text := 'momo:' || lower(_provider) || ':' || _provider_reference;
begin
  if coalesce(trim(_provider_reference), '') = '' then
    raise exception 'Provider reference is required';
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 then
    raise exception 'Deposit amount must be positive';
  end if;

  -- Already handled. The provider retries callbacks; this is what makes that safe.
  select id into _entry from public.journal_entries where idempotency_key = _key;
  if found then
    return _entry;
  end if;
  select journal_entry_id into _entry
    from public.unmatched_momo_deposits
   where provider = _provider and provider_reference = _provider_reference
     and journal_entry_id is not null;
  if found then
    return _entry;
  end if;

  _num := nullif(regexp_replace(coalesce(_payer_number, ''), '[^0-9]', '', 'g'), '');

  -- Match on the reference the investor was given first: it is the number they
  -- were told to quote, so it is the strongest signal. Then fall back to the paying
  -- number, but only when exactly one deposit is awaiting that number — guessing
  -- between two of them would credit the wrong person.
  if coalesce(trim(_quoted_reference), '') <> '' then
    select * into _i from public.momo_deposit_intents
     where reference = upper(trim(_quoted_reference))
       and status = 'awaiting_payment'
     for update;
    if found then
      _intent := _i.id;
    else
      _reason := format('Quoted reference %s does not match a deposit waiting for payment',
                        upper(trim(_quoted_reference)));
    end if;
  end if;

  if _intent is null and _reason is null and _num is not null then
    select count(*) into _waiting from public.momo_deposit_intents
     where momo_number = _num and status = 'awaiting_payment' and expires_at > now();
    if _waiting = 1 then
      select * into _i from public.momo_deposit_intents
       where momo_number = _num and status = 'awaiting_payment' and expires_at > now()
       for update;
      _intent := _i.id;
    elsif _waiting > 1 then
      _reason := format('%s has %s deposits waiting; the reference was not quoted',
                        coalesce(_payer_number, _num), _waiting);
    else
      _reason := format('No deposit waiting from %s', coalesce(_payer_number, _num));
    end if;
  end if;

  if _intent is null and _reason is null then
    _reason := 'No reference quoted and no payer number supplied';
  end if;

  if _intent is not null then
    select * into _i from public.momo_deposit_intents where id = _intent for update;
    if _i.expires_at <= now() and _i.status = 'expired' then
      -- The date a person would put on it, not the UTC one: an intent that lapses
      -- at 00:30 EAT expired on that day, and ::date would name the day before.
      _reason := format('Deposit %s expired on %s', _i.reference,
        to_char(_i.expires_at at time zone 'Africa/Kampala', 'DD Mon YYYY'));
      _intent := null;
    elsif _i.amount_ugx <> _amount_ugx then
      -- The money is real but the figure is not what was asked for. Crediting the
      -- difference silently would be inventing a deposit nobody agreed to.
      _reason := format('Deposit %s was for %s but %s arrived',
                        _i.reference, _i.amount_ugx, _amount_ugx);
      _intent := null;
    end if;
  end if;

  if _intent is not null then
    _entry := public.confirm_momo_deposit(_i.investor_id, _amount_ugx, _provider, _provider_reference);
    update public.momo_deposit_intents
       set status = 'paid', journal_entry_id = _entry, matched_at = now()
     where id = _i.id;
    return _entry;
  end if;

  -- Unmatched: recorded, not discarded. The money is at the aggregator either way,
  -- and an admin needs the payer details to give it back or place it.
  insert into public.unmatched_momo_deposits
    (provider, provider_reference, amount_ugx, payer_number, payer_name, reason)
  values (_provider, _provider_reference, _amount_ugx, _payer_number, _payer_name, _reason)
  on conflict (provider, provider_reference) do nothing
  returning id into _unm;

  return null;
end;
$$;

revoke execute on function public.reconcile_momo_deposit(text, text, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.reconcile_momo_deposit(text, text, bigint, text, text, text)
  to service_role;

-- Someone has to place the money. An admin either credits the investor it belongs
-- to, or sends it to suspense pending a refund; either way the decision is
-- recorded against the row rather than being a phone call nobody wrote down.
create or replace function public.resolve_unmatched_deposit(
  _unmatched_id uuid,
  _investor_id  uuid,
  _note         text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _u     public.unmatched_momo_deposits;
  _entry uuid;
  _wallet uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can place an unmatched deposit'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_note), '') = '' then
    raise exception 'Say where this money came from or where it is going';
  end if;

  select * into _u from public.unmatched_momo_deposits where id = _unmatched_id for update;
  if not found then
    raise exception 'Deposit not found';
  end if;
  if _u.status = 'resolved' then
    return _u.journal_entry_id;   -- retry
  end if;

  if _investor_id is not null then
    _wallet := public._wallet_account(_investor_id);
    if _wallet is null then
      raise exception 'That person has no wallet';
    end if;
    -- The credit itself is the same idempotent call the callback would have made,
    -- so the ledger shape does not depend on which route the money took.
    _entry := public.confirm_momo_deposit(_investor_id, _u.amount_ugx, _u.provider,
                                          _u.provider_reference);
  else
    -- No home for it: MoMo clearing to suspense, so the aggregator balance still
    -- agrees while somebody arranges the refund.
    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('adjustment', _u.provider_reference,
            'unmatched-momo:' || _u.id,
            'Unmatched Mobile Money deposit parked in suspense', auth.uid())
    returning id into _entry;
    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('suspense'), _u.amount_ugx, 0),
      (_entry, public._system_account('momo_clearing'), 0, _u.amount_ugx);
  end if;

  update public.unmatched_momo_deposits
     set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
         resolution_note = trim(_note), journal_entry_id = _entry
   where id = _u.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Expiry
-- ---------------------------------------------------------------------
create or replace function public.expire_momo_deposit_intents()
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _n integer;
begin
  update public.momo_deposit_intents
     set status = 'expired'
   where status = 'awaiting_payment' and expires_at <= now();
  get diagnostics _n = row_count;
  return _n;
end;
$$;

revoke execute on function public.expire_momo_deposit_intents() from public, anon, authenticated;

create or replace function public.run_momo_deposit_expiry()
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not (public.is_admin() or public.is_auditor()) then
    raise exception 'Only platform staff can run the expiry' using errcode = 'insufficient_privilege';
  end if;
  return public.expire_momo_deposit_intents();
end;
$$;

revoke execute on function public.run_momo_deposit_expiry() from public, anon;
grant  execute on function public.run_momo_deposit_expiry() to authenticated;

-- ---------------------------------------------------------------------
-- 7. Reads
-- ---------------------------------------------------------------------
create or replace function public.get_my_momo_deposits()
returns table (
  id           uuid,
  amount_ugx   bigint,
  momo_network text,
  momo_number  text,
  reference    text,
  status       public.momo_deposit_status,
  expires_at   timestamptz,
  created_at   timestamptz,
  matched_at   timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  return query
  select d.id, d.amount_ugx, d.momo_network, d.momo_number, d.reference,
         d.status, d.expires_at, d.created_at, d.matched_at
  from public.momo_deposit_intents d
  where d.investor_id = _me
  order by d.created_at desc
  limit 20;
end;
$$;

create or replace function public.list_unmatched_deposits()
returns table (
  id                uuid,
  provider          text,
  provider_reference text,
  amount_ugx        bigint,
  payer_number      text,
  payer_name        text,
  reason            text,
  status            public.unmatched_deposit_status,
  arrived_at        timestamptz,
  resolution_note   text,
  resolved_by_name  text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.is_auditor()) then
    raise exception 'Not allowed to see unmatched deposits' using errcode = 'insufficient_privilege';
  end if;
  return query
  select u.id, u.provider, u.provider_reference, u.amount_ugx, u.payer_number, u.payer_name,
         u.reason, u.status, u.created_at, u.resolution_note, p.full_name
  from public.unmatched_momo_deposits u
  left join public.profiles p on p.id = u.resolved_by
  order by (u.status = 'open') desc, u.created_at desc
  limit 100;
end;
$$;

revoke execute on function
  public.initiate_momo_deposit(uuid, bigint, text, text),
  public.cancel_momo_deposit(uuid),
  public.resolve_unmatched_deposit(uuid, uuid, text),
  public.get_my_momo_deposits(),
  public.list_unmatched_deposits()
from public, anon;
grant execute on function
  public.initiate_momo_deposit(uuid, bigint, text, text),
  public.cancel_momo_deposit(uuid),
  public.resolve_unmatched_deposit(uuid, uuid, text),
  public.get_my_momo_deposits(),
  public.list_unmatched_deposits()
to authenticated;
