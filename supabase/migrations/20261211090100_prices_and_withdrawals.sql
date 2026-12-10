-- =====================================================================
-- Luba Commodity Trading Platform — 0007 Price schedule and withdrawals
--
-- Prices (business decisions 6.2):
--  * Scheduled publishing at 09:00 and 21:00 Kampala time, within
--    platform_settings.price_window_minutes either side.
--  * Outside the window, a change to an existing price must be marked
--    as an emergency override and carry a note. A commodity's first
--    price can be published at any time.
--
-- Withdrawals (business decisions 9.2):
--  * Requesting a withdrawal immediately moves amount + fee out of the
--    wallet into the withdrawal_payable account, so held money cannot
--    be traded or withdrawn twice.
--  * pending -> approved -> paid | failed; pending -> rejected | cancelled.
--  * Above withdrawal_second_approval_ugx, two different admins must
--    approve. An admin can never approve or pay out their own request.
--  * Paid: withdrawal_payable -> MoMo/bank clearing (+ fee revenue).
--  * Rejected, cancelled or failed: one reversing entry returns the
--    full held amount to the wallet.
--
-- ASSUMPTIONS (configurable, pending client confirmation): fee 0,
-- minimum UGX 5,000, maximum UGX 5,000,000 per request, second approval
-- from UGX 1,000,000. Payouts are sent manually and recorded here until
-- a payment aggregator is chosen. The destination is entered per
-- request; admins check its name against the KYC-verified name.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column price_window_minutes            integer not null default 30
    check (price_window_minutes between 0 and 180),
  add column withdrawals_enabled             boolean not null default true,
  add column withdrawal_fee_ugx              bigint  not null default 0       check (withdrawal_fee_ugx >= 0),
  add column withdrawal_min_ugx              bigint  not null default 5000    check (withdrawal_min_ugx > 0),
  add column withdrawal_max_ugx              bigint  not null default 5000000 check (withdrawal_max_ugx > 0),
  add column withdrawal_second_approval_ugx  bigint  not null default 1000000 check (withdrawal_second_approval_ugx > 0),
  add constraint withdrawal_limits_ordered check (withdrawal_max_ugx >= withdrawal_min_ugx);

-- ---------------------------------------------------------------------
-- 2. Price publishing schedule
-- ---------------------------------------------------------------------
create or replace function public.is_price_window_open()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.platform_settings s,
         (values (time '09:00'), (time '21:00')) as slot (t)
    where abs(extract(epoch from ((now() at time zone 'Africa/Kampala')::time - slot.t)))
          <= s.price_window_minutes * 60
  );
$$;

-- Same signature as 0003, so existing grants are kept.
create or replace function public.publish_price(
  _commodity_id uuid,
  _buy_price_per_kg bigint,
  _sell_price_per_kg bigint,
  _farmer_price_per_kg bigint default null,
  _is_emergency boolean default false,
  _note text default null
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  _id   bigint;
  _note_clean text := nullif(trim(_note), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can publish prices' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id) then
    raise exception 'Unknown commodity';
  end if;
  if coalesce(_buy_price_per_kg, 0) <= 0 or coalesce(_sell_price_per_kg, 0) <= 0
     or (_farmer_price_per_kg is not null and _farmer_price_per_kg <= 0) then
    raise exception 'Prices must be positive whole shillings';
  end if;
  if _sell_price_per_kg > _buy_price_per_kg then
    raise exception 'The buy-back price cannot be higher than the selling price';
  end if;

  if exists (select 1 from public.commodity_prices where commodity_id = _commodity_id)
     and not public.is_price_window_open()
     and not coalesce(_is_emergency, false) then
    raise exception 'Prices are published at 09:00 and 21:00. Outside those times, mark the change as an emergency and give a reason';
  end if;
  if coalesce(_is_emergency, false) and _note_clean is null then
    raise exception 'Give a reason for an emergency price change';
  end if;

  insert into public.commodity_prices (
    commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx,
    farmer_price_per_kg_ugx, is_emergency_override, note, published_by)
  values (_commodity_id, _buy_price_per_kg, _sell_price_per_kg,
          _farmer_price_per_kg, coalesce(_is_emergency, false), _note_clean, auth.uid())
  returning id into _id;

  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. withdrawal_payable is credit-normal (money owed out to investors)
-- ---------------------------------------------------------------------
create or replace view public.account_balances
with (security_invoker = true) as
select
  a.id as account_id,
  a.account_type,
  a.owner_id,
  case when a.account_type in ('investor_wallet', 'farmer_payable', 'fee_revenue', 'withdrawal_payable')
       then coalesce(sum(l.credit - l.debit), 0)
       else coalesce(sum(l.debit - l.credit), 0)
  end::bigint as balance_ugx
from public.money_accounts a
left join public.journal_lines l on l.account_id = a.id
group by a.id, a.account_type, a.owner_id;

create or replace function public._account_balance(_account uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select case when a.account_type in ('investor_wallet', 'farmer_payable', 'fee_revenue', 'withdrawal_payable')
              then coalesce(sum(l.credit - l.debit), 0)
              else coalesce(sum(l.debit - l.credit), 0) end::bigint
  from public.money_accounts a
  left join public.journal_lines l on l.account_id = a.id
  where a.id = _account
  group by a.account_type;
$$;

insert into public.money_accounts (account_type, name)
values ('withdrawal_payable', 'Withdrawals awaiting payout');

-- ---------------------------------------------------------------------
-- 4. Withdrawal requests
-- ---------------------------------------------------------------------
create type public.withdrawal_method as enum ('mobile_money', 'bank');
create type public.withdrawal_status as enum (
  'pending', 'approved', 'paid', 'rejected', 'cancelled', 'failed'
);

create table public.withdrawal_requests (
  id                     uuid primary key,
  investor_id            uuid not null references public.profiles (id) on delete restrict,
  client_request_id      uuid not null,            -- idempotency: one per submit attempt
  amount_ugx             bigint not null check (amount_ugx > 0),   -- paid out to the investor
  fee_ugx                bigint not null check (fee_ugx >= 0),
  method                 public.withdrawal_method not null,
  momo_network           text check (momo_network in ('MTN', 'AIRTEL')),
  momo_number            text check (momo_number ~ '^2567[0-9]{8}$'),
  bank_name              text,
  bank_account_name      text,
  bank_account_number    text,
  status                 public.withdrawal_status not null default 'pending',
  needs_second_approval  boolean not null,
  first_approved_by      uuid references public.profiles (id),
  first_approved_at      timestamptz,
  second_approved_by     uuid references public.profiles (id),
  second_approved_at     timestamptz,
  decided_by             uuid references public.profiles (id),   -- who paid, rejected, cancelled or failed it
  decided_at             timestamptz,
  decision_note          text,
  payout_reference       text,
  hold_entry_id          uuid not null unique references public.journal_entries (id),
  settlement_entry_id    uuid unique references public.journal_entries (id),
  created_at             timestamptz not null default now(),
  constraint withdrawal_client_request_uq unique (investor_id, client_request_id),
  constraint destination_matches_method check (
    (method = 'mobile_money' and momo_network is not null and momo_number is not null
       and bank_name is null and bank_account_name is null and bank_account_number is null)
    or
    (method = 'bank' and bank_name is not null and bank_account_name is not null
       and bank_account_number is not null and momo_network is null and momo_number is null)
  ),
  constraint approvers_differ check (second_approved_by is null or second_approved_by <> first_approved_by),
  constraint settled_has_entry check (
    (status in ('paid', 'rejected', 'cancelled', 'failed')) = (settlement_entry_id is not null)
  ),
  constraint paid_has_reference check (status <> 'paid' or payout_reference is not null)
);

create index withdrawal_requests_investor_idx on public.withdrawal_requests (investor_id, created_at desc);
create index withdrawal_requests_open_idx on public.withdrawal_requests (status, created_at)
  where status in ('pending', 'approved');

create trigger audit_withdrawal_requests after insert or update on public.withdrawal_requests
  for each row execute function public.audit_row_change();
create trigger withdrawal_requests_no_delete before delete on public.withdrawal_requests
  for each row execute function public.forbid_mutation();
create trigger withdrawal_requests_no_truncate before truncate on public.withdrawal_requests
  for each statement execute function public.forbid_mutation();

alter table public.withdrawal_requests enable row level security;
create policy withdrawal_requests_select on public.withdrawal_requests for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
revoke insert, update, delete, truncate on public.withdrawal_requests from anon, authenticated;
revoke all on public.withdrawal_requests from anon;

-- ---------------------------------------------------------------------
-- 5. Withdrawal functions
-- ---------------------------------------------------------------------

-- Return a held withdrawal to the wallet with one reversing entry.
create or replace function public._reverse_withdrawal_hold(_req public.withdrawal_requests, _memo text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  _entry uuid;
  _total bigint := _req.amount_ugx + _req.fee_ugx;
begin
  insert into public.journal_entries (entry_type, reference, idempotency_key, reverses_entry_id, memo, created_by)
  values ('reversal', _req.id::text, 'withdrawal-return:' || _req.id, _req.hold_entry_id, _memo, auth.uid())
  returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, public._system_account('withdrawal_payable'), _total, 0),
    (_entry, public._wallet_account(_req.investor_id), 0, _total);

  return _entry;
end;
$$;
revoke execute on function public._reverse_withdrawal_hold(public.withdrawal_requests, text)
  from public, anon, authenticated;

-- 5a. Investor requests a withdrawal. Retrying with the same
--     _client_request_id returns the first request instead of a second one.
create or replace function public.request_withdrawal(
  _client_request_id    uuid,
  _amount_ugx           bigint,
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
  _wallet  uuid;
  _entry   uuid;
  _digits  text;
  _msisdn  text;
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
          'Withdrawal to ' || case when _method = 'bank' then 'bank' else 'Mobile Money' end
            || ' (awaiting payout)', _uid)
  returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, _wallet, _amount_ugx + _s.withdrawal_fee_ugx, 0),
    (_entry, public._system_account('withdrawal_payable'), 0, _amount_ugx + _s.withdrawal_fee_ugx);

  insert into public.withdrawal_requests (
    id, investor_id, client_request_id, amount_ugx, fee_ugx, method,
    momo_network, momo_number, bank_name, bank_account_name, bank_account_number,
    needs_second_approval, hold_entry_id)
  values (
    _id, _uid, _client_request_id, _amount_ugx, _s.withdrawal_fee_ugx, _method,
    case when _method = 'mobile_money' then upper(_momo_network) end,
    _msisdn,
    case when _method = 'bank' then trim(_bank_name) end,
    case when _method = 'bank' then trim(_bank_account_name) end,
    case when _method = 'bank' then regexp_replace(trim(_bank_account_number), '\s+', '', 'g') end,
    _amount_ugx >= _s.withdrawal_second_approval_ugx, _entry);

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

-- 5b. Investor cancels their own request before it is approved.
create or replace function public.cancel_withdrawal(_request_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare _r public.withdrawal_requests;
begin
  select * into _r from public.withdrawal_requests where id = _request_id for update;
  if not found or _r.investor_id is distinct from auth.uid() then
    raise exception 'Withdrawal not found';
  end if;
  if _r.status = 'cancelled' then return; end if;
  if _r.status <> 'pending' then
    raise exception 'This withdrawal is already %', _r.status;
  end if;

  update public.withdrawal_requests
     set status = 'cancelled', decided_by = auth.uid(), decided_at = now(),
         settlement_entry_id = public._reverse_withdrawal_hold(_r, 'Withdrawal cancelled, money returned')
   where id = _r.id;
end;
$$;

-- 5c. Admin approves or rejects a pending request.
create or replace function public.review_withdrawal(
  _request_id uuid, _approve boolean, _note text default null
) returns public.withdrawal_status
language plpgsql security definer set search_path = ''
as $$
declare
  _r    public.withdrawal_requests;
  _uid  uuid := auth.uid();
  _note_clean text := nullif(trim(_note), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review withdrawals' using errcode = 'insufficient_privilege';
  end if;

  select * into _r from public.withdrawal_requests where id = _request_id for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if _r.investor_id = _uid then
    raise exception 'You cannot review your own withdrawal' using errcode = 'insufficient_privilege';
  end if;
  if _r.status <> 'pending' then
    raise exception 'This withdrawal was already %', _r.status;
  end if;
  if _approve is null then
    raise exception 'Choose approve or reject';
  end if;

  if not _approve then
    if _note_clean is null then
      raise exception 'Give a reason for rejecting, so the investor knows what to fix';
    end if;
    update public.withdrawal_requests
       set status = 'rejected', decided_by = _uid, decided_at = now(), decision_note = _note_clean,
           settlement_entry_id = public._reverse_withdrawal_hold(_r, 'Withdrawal not approved, money returned: ' || _note_clean)
     where id = _r.id;
    return 'rejected';
  end if;

  if _r.first_approved_by is null then
    update public.withdrawal_requests
       set first_approved_by = _uid, first_approved_at = now(),
           status = case when _r.needs_second_approval then 'pending' else 'approved' end::public.withdrawal_status
     where id = _r.id;
    return case when _r.needs_second_approval then 'pending' else 'approved' end::public.withdrawal_status;
  end if;

  if _r.first_approved_by = _uid then
    raise exception 'A second admin must give the second approval';
  end if;
  update public.withdrawal_requests
     set second_approved_by = _uid, second_approved_at = now(), status = 'approved'
   where id = _r.id;
  return 'approved';
end;
$$;

-- 5d. Admin records the payout result for an approved request.
create or replace function public.complete_withdrawal(
  _request_id uuid, _paid boolean, _payout_reference text default null, _note text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _r      public.withdrawal_requests;
  _uid    uuid := auth.uid();
  _entry  uuid;
  _ref    text := nullif(trim(_payout_reference), '');
  _note_clean text := nullif(trim(_note), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can complete withdrawals' using errcode = 'insufficient_privilege';
  end if;

  select * into _r from public.withdrawal_requests where id = _request_id for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if _r.investor_id = _uid then
    raise exception 'You cannot complete your own withdrawal' using errcode = 'insufficient_privilege';
  end if;
  if _r.status <> 'approved' then
    raise exception 'This withdrawal is %, not approved', _r.status;
  end if;
  if _paid is null then
    raise exception 'Choose paid or failed';
  end if;

  if _paid then
    if _ref is null then
      raise exception 'Enter the Mobile Money or bank transaction reference';
    end if;

    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('withdrawal', _ref, 'withdrawal-payout:' || _r.id, 'Withdrawal paid out', _uid)
    returning id into _entry;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('withdrawal_payable'), _r.amount_ugx + _r.fee_ugx, 0),
      (_entry, public._system_account(
                 case when _r.method = 'bank' then 'bank_clearing' else 'momo_clearing' end::public.money_account_type),
               0, _r.amount_ugx);
    if _r.fee_ugx > 0 then
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      values (_entry, public._system_account('fee_revenue'), 0, _r.fee_ugx);
    end if;

    update public.withdrawal_requests
       set status = 'paid', decided_by = _uid, decided_at = now(), decision_note = _note_clean,
           payout_reference = _ref, settlement_entry_id = _entry
     where id = _r.id;
  else
    if _note_clean is null then
      raise exception 'Give a reason the payout failed';
    end if;
    update public.withdrawal_requests
       set status = 'failed', decided_by = _uid, decided_at = now(), decision_note = _note_clean,
           settlement_entry_id = public._reverse_withdrawal_hold(_r, 'Withdrawal payout failed, money returned: ' || _note_clean)
     where id = _r.id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.is_price_window_open(),
  public.request_withdrawal(uuid, bigint, public.withdrawal_method, text, text, text, text, text),
  public.cancel_withdrawal(uuid),
  public.review_withdrawal(uuid, boolean, text),
  public.complete_withdrawal(uuid, boolean, text, text)
from public, anon;

grant execute on function
  public.is_price_window_open(),
  public.request_withdrawal(uuid, bigint, public.withdrawal_method, text, text, text, text, text),
  public.cancel_withdrawal(uuid),
  public.review_withdrawal(uuid, boolean, text),
  public.complete_withdrawal(uuid, boolean, text, text)
to authenticated;
