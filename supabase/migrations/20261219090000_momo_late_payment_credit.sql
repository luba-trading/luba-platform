-- A correct payment that arrives after the deposit's time is credited
-- =====================================================================
-- 20261211242600 made expiry a rule: `reconcile_momo_deposit()` refused any payment
-- that arrived after `expires_at` and sent it to the unmatched queue. That was the
-- conservative choice while nothing was known about the provider. It is the wrong
-- default for a hosted checkout, where the payment page can stay open after our
-- window has closed, so every slow payer would become manual work for an admin.
--
-- The window protects nothing here. A wallet top-up has no price that can move,
-- unlike a trade quote, and the reference is unique to one investor and one amount.
-- So a payment that matches on every point that matters is credited:
--
--   * it quotes a reference we issued,
--   * for exactly the amount the investor asked to deposit,
--   * and the deposit was not paid already and not cancelled.
--
-- Lateness alone no longer sends money to the queue. Everything else still does:
-- a different amount, a paid or cancelled deposit, an unknown reference, and a
-- payment with no reference (the paying-number fallback still only considers a
-- deposit that is waiting and in time, because a number alone is not strong enough
-- to credit a deposit nobody is expecting any more).
--
-- Nothing else in `reconcile_momo_deposit()` changes. The function is replaced whole
-- because the check that moves sits in the middle of it. The sweeper keeps marking
-- stale deposits `expired` for the screens; a late payment moves such a deposit
-- from `expired` to `paid`, which `paid_has_entry` allows.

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
  -- first and whatever status the deposit is in: a paid or cancelled deposit has to
  -- be named as such in the queue, not reported as "no match".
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
  -- number and is still in time: guessing between two of them would credit the wrong
  -- person, and a number alone does not justify reviving an expired deposit.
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

  -- A deposit was found. Whether it can be credited is decided from its status and
  -- the amount. The clock is deliberately not part of it (see the top of this file).
  if _hit then
    if _i.status = 'paid' then
      _reason := format('Deposit %s was already paid', _i.reference);
    elsif _i.status = 'cancelled' then
      _reason := format('Deposit %s was cancelled by the investor', _i.reference);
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

-- Replacing a function keeps its grants; restated so this file is self-contained.
revoke execute on function public.reconcile_momo_deposit(text, text, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function public.reconcile_momo_deposit(text, text, bigint, text, text, text)
  to service_role;
