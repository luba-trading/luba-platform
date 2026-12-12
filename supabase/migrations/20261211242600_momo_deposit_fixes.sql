-- Corrections to 20261211242500_momo_deposit_intents.sql
-- =====================================================================
-- That migration is already applied to production, so it is not edited;
-- this one replaces what was wrong in it. Nothing here touches data: no
-- Mobile Money callback has been received, so there are no intents or
-- unmatched deposits to repair. Check that before pushing:
--
--     select count(*) from public.momo_deposit_intents;
--     select count(*) from public.unmatched_momo_deposits;
--
-- What changes, and why:
--
-- 1. GRANTS. The two new tables had no grant to the Data API roles. Since
--    Supabase removed default grants, `authenticated` could not read them, so
--    the row-level-security policies written for them never applied and
--    24_momo_deposits.sql failed with "permission denied". Row-level security
--    still decides which rows anyone sees.
--
-- 2. AIRTEL. The network/prefix cross-check refused every Airtel number: all
--    Ugandan mobile numbers start 2567, and the check rejected "2567…" for
--    Airtel. It also accepted Airtel prefixes as MTN. It is removed. The
--    aggregator reports the real network on the callback, and a wrong choice
--    here only means a deposit that never matches, which lands in the
--    unmatched queue with a reason.
--
-- 3. EXPIRY IS A RULE, NOT A SWEEP. reconcile_momo_deposit() credited an
--    intent whose time had passed if the sweeper had not yet marked it
--    expired, and its "expired on …" branch could never run. It now looks the
--    intent up by reference whatever its status and decides from the clock, so
--    the outcome no longer depends on when a job last ran. A late payment goes
--    to the unmatched queue with the reason. (If you would rather credit a
--    correct payment that arrives a little late, change that one branch.)
--    The sweeper was also never scheduled; it is now, every 5 minutes.
--
-- 4. SUSPENSE DIRECTION. Parking unmatched money posted debit suspense /
--    credit clearing. The cash had never been recorded in the ledger, so that
--    left clearing short of what the aggregator holds by the amount parked.
--    It is now debit clearing / credit suspense.
--
-- 5. NO SELF-CREDIT. An admin could place unmatched money into their own
--    wallet. That is refused, in line with the other maker-checker rules.
--
-- 6. ONE OPEN DEPOSIT, ACTUALLY. The "one deposit at a time" rule was a count
--    followed by an insert, so two simultaneous requests could both pass. The
--    investor's profile row is now locked first.
--
-- 7. MIN <= MAX. The smallest deposit could be set above the largest, which
--    silently refuses every deposit.
--
-- NOT done here, because each needs a decision rather than a patch:
--   * a second admin approving placements of unmatched money,
--   * proving the investor controls the Mobile Money number they enter, which
--     the match-by-number fallback relies on,
--   * comparing the payer's name with the investor's KYC name,
--   * the posting that takes money out of suspense once a refund is sent.

-- ---------------------------------------------------------------------
-- 1. Grants
-- ---------------------------------------------------------------------
grant select on public.momo_deposit_intents, public.unmatched_momo_deposits to authenticated;

grant select, insert, update, delete
  on public.momo_deposit_intents, public.unmatched_momo_deposits to service_role;
grant usage, select on sequence public.momo_deposit_reference_seq to service_role;

-- ---------------------------------------------------------------------
-- 7. Min <= max
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add constraint momo_deposit_min_le_max check (momo_deposit_min_ugx <= momo_deposit_max_ugx);

-- ---------------------------------------------------------------------
-- 2 and 6. Starting a deposit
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

  -- Serialise this investor's requests, so "one deposit at a time" holds when two
  -- arrive together. A retry of the same request waits here and then finds the
  -- first one below.
  perform 1 from public.profiles where id = _me for update;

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
  -- callback matching on the number has one shape to compare. The network is not
  -- inferred from the prefix: see the note at the top of this file.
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

-- ---------------------------------------------------------------------
-- 3. Matching a callback
-- ---------------------------------------------------------------------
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
  _hit      boolean := false;
  _num      text;
  _waiting  bigint;
  _reason   text;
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

  -- The reference the investor was given is the strongest signal, so it is tried
  -- first and whatever status the deposit is in: a paid, cancelled or expired
  -- deposit has to be named as such in the queue, not reported as "no match".
  if coalesce(trim(_quoted_reference), '') <> '' then
    select * into _i from public.momo_deposit_intents
     where reference = upper(trim(_quoted_reference))
     for update;
    if found then
      _hit := true;
    else
      _reason := format('Quoted reference %s does not match a deposit waiting for payment',
                        upper(trim(_quoted_reference)));
    end if;
  end if;

  -- Then the paying number, but only when exactly one deposit is awaiting that
  -- number: guessing between two of them would credit the wrong person.
  if not _hit and _reason is null and _num is not null then
    select count(*) into _waiting from public.momo_deposit_intents
     where momo_number = _num and status = 'awaiting_payment' and expires_at > now();
    if _waiting = 1 then
      select * into _i from public.momo_deposit_intents
       where momo_number = _num and status = 'awaiting_payment' and expires_at > now()
       for update;
      _hit := found;   -- false if another callback closed it while this one waited
      if not _hit then
        _reason := format('No deposit waiting from %s', coalesce(_payer_number, _num));
      end if;
    elsif _waiting > 1 then
      _reason := format('%s has %s deposits waiting; the reference was not quoted',
                        coalesce(_payer_number, _num), _waiting);
    else
      _reason := format('No deposit waiting from %s', coalesce(_payer_number, _num));
    end if;
  end if;

  if not _hit and _reason is null then
    _reason := 'No reference quoted and no payer number supplied';
  end if;

  -- A deposit was found. Whether it can be credited is decided here, from its
  -- status and the clock, and never from whether the expiry job has run.
  if _hit then
    if _i.status = 'paid' then
      _reason := format('Deposit %s was already paid', _i.reference);
    elsif _i.status = 'cancelled' then
      _reason := format('Deposit %s was cancelled by the investor', _i.reference);
    elsif _i.status = 'expired' or _i.expires_at <= now() then
      -- The date a person would put on it, not the UTC one: an intent that lapses
      -- at 00:30 EAT expired on that day, and ::date would name the day before.
      _reason := format('Deposit %s expired on %s', _i.reference,
        to_char(_i.expires_at at time zone 'Africa/Kampala', 'DD Mon YYYY'));
    elsif _i.amount_ugx <> _amount_ugx then
      -- The money is real but the figure is not what was asked for. Crediting the
      -- difference silently would be inventing a deposit nobody agreed to.
      _reason := format('Deposit %s was for %s but %s arrived',
                        _i.reference, _i.amount_ugx, _amount_ugx);
    else
      _entry := public.confirm_momo_deposit(_i.investor_id, _amount_ugx, _provider, _provider_reference);
      update public.momo_deposit_intents
         set status = 'paid', journal_entry_id = _entry, matched_at = now()
       where id = _i.id;
      return _entry;
    end if;
  end if;

  -- Unmatched: recorded, not discarded. The money is at the aggregator either way,
  -- and an admin needs the payer details to give it back or place it.
  insert into public.unmatched_momo_deposits
    (provider, provider_reference, amount_ugx, payer_number, payer_name, reason)
  values (_provider, _provider_reference, _amount_ugx, _payer_number, _payer_name, _reason)
  on conflict (provider, provider_reference) do nothing;

  return null;
end;
$$;

-- ---------------------------------------------------------------------
-- 4 and 5. Placing unmatched money
-- ---------------------------------------------------------------------
create or replace function public.resolve_unmatched_deposit(
  _unmatched_id uuid,
  _investor_id  uuid,
  _note         text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _u      public.unmatched_momo_deposits;
  _entry  uuid;
  _wallet uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can place an unmatched deposit'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_note), '') = '' then
    raise exception 'Say where this money came from or where it is going';
  end if;
  -- Money that belongs to someone else, placed by the person who benefits. The
  -- other maker-checker rules refuse the same thing for deposits and withdrawals.
  if _investor_id is not null and _investor_id = auth.uid() then
    raise exception 'You cannot place unmatched money into your own wallet'
      using errcode = 'insufficient_privilege';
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
    -- No home for it. The cash arrived at the aggregator but was never recorded
    -- here, so this is where it enters the books: debit clearing (what the
    -- aggregator holds) and credit suspense (money held for someone else).
    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('adjustment', _u.provider_reference,
            'unmatched-momo:' || _u.id,
            'Unmatched Mobile Money deposit parked in suspense', auth.uid())
    returning id into _entry;
    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('momo_clearing'), _u.amount_ugx, 0),
      (_entry, public._system_account('suspense'), 0, _u.amount_ugx);
  end if;

  update public.unmatched_momo_deposits
     set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
         resolution_note = trim(_note), journal_entry_id = _entry
   where id = _u.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. The expiry sweeper, every 5 minutes
-- ---------------------------------------------------------------------
-- It only tidies status for the screens; correctness no longer depends on it.
do $$
begin
  begin
    perform cron.unschedule('luba-momo-deposit-expiry');
  exception when others then
    null;  -- job did not exist yet
  end;

  perform cron.schedule(
    'luba-momo-deposit-expiry',
    '*/5 * * * *',
    'select public.expire_momo_deposit_intents();'
  );
end $$;