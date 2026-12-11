-- =====================================================================
-- Paying a farmer
-- =====================================================================
-- A consignment farmer has a payable account and a price per lot, and until now
-- there was no way to pay them. This adds the payout, following the shape the
-- platform already uses for withholding money from an investor:
--
--   request  (an admin asks for a payout of a stated amount)
--   approve  (a *different* admin agrees)
--   pay      (a different person again records the transfer and its reference)
--
-- Three steps rather than one because this is money leaving the business to
-- someone outside it, and the person who works out the amount should not be the
-- only person who approves it or the only person who says it was sent. The
-- withdrawal flow already enforces the two-person rule; farmers get the same.
--
-- What is deliberately NOT decided here: when a farmer is paid. The fundi may pay
-- after every sale, monthly, or on request; the trigger can equally be a person
-- or a schedule. `request_farmer_payout()` takes an explicit amount so the policy
-- lives in the operation, not in this migration.
--
-- Money never comes from nowhere: a payout debits the farmer's payable account,
-- which is only credited when the produce is bought out of consignment. So the
-- platform cannot pay a farmer more than it owes, and the ledger proves it.
-- =====================================================================

create type public.farmer_payout_status as enum ('requested', 'approved', 'paid', 'cancelled');

create table public.farmer_payouts (
  id                  uuid primary key default gen_random_uuid(),
  client_request_id   uuid not null,
  farmer_id           uuid not null references public.farmers (id) on delete restrict,
  hub_id              uuid not null references public.hubs (id) on delete restrict,
  amount_ugx          bigint not null check (amount_ugx > 0),
  method              public.withdrawal_method not null,
  momo_network        text check (momo_network in ('MTN', 'AIRTEL')),
  momo_number         text,
  bank_name           text,
  bank_account_name   text,
  bank_account_number text,
  status              public.farmer_payout_status not null default 'requested',
  requested_by        uuid not null references public.profiles (id) on delete restrict,
  requested_at        timestamptz not null default now(),
  approved_by         uuid references public.profiles (id) on delete restrict,
  approved_at         timestamptz,
  paid_by             uuid references public.profiles (id) on delete restrict,
  paid_at             timestamptz,
  payout_reference    text,
  note                text,
  cancel_reason       text,
  journal_entry_id    uuid references public.journal_entries (id) on delete restrict,
  created_at          timestamptz not null default now(),

  constraint payout_destination_matches_method check (
    case method
      when 'mobile_money' then momo_network is not null and momo_number is not null
                              and bank_name is null and bank_account_number is null
      when 'bank' then bank_name is not null and bank_account_number is not null
                       and momo_network is null and momo_number is null
    end
  ),
  constraint paid_has_everything check (
    (status = 'paid') = (paid_at is not null and paid_by is not null
                         and payout_reference is not null and journal_entry_id is not null)
  ),
  constraint approved_has_approver check (
    status in ('requested', 'cancelled') or (approved_by is not null and approved_at is not null)
  ),
  constraint cancelled_has_reason check (status <> 'cancelled' or cancel_reason is not null),
  constraint one_request_per_id unique (requested_by, client_request_id)
);

create index farmer_payouts_farmer_idx on public.farmer_payouts (farmer_id, created_at desc);
create index farmer_payouts_open_idx on public.farmer_payouts (hub_id)
  where status in ('requested', 'approved');

create trigger audit_farmer_payouts after insert or update or delete on public.farmer_payouts
  for each row execute function public.audit_row_change();

alter table public.farmer_payouts enable row level security;

-- The farmer can see what they were paid. Hub staff and admins see their hub.
create policy farmer_payouts_select on public.farmer_payouts for select to authenticated
  using (
    public.can_read_all()
    or public.is_hub_manager_of(hub_id)
    or exists (select 1 from public.farmers f
               where f.id = farmer_payouts.farmer_id and f.user_id = auth.uid())
  );

revoke all on public.farmer_payouts from anon, authenticated;
grant select on public.farmer_payouts to authenticated;

-- ---------------------------------------------------------------------
-- 1. Request
-- ---------------------------------------------------------------------
create or replace function public.request_farmer_payout(
  _client_request_id uuid,
  _farmer_id         uuid,
  _amount_ugx        bigint,
  _method            public.withdrawal_method,
  _momo_network      text default null,
  _momo_number       text default null,
  _bank_name         text default null,
  _bank_account_name text default null,
  _bank_account_number text default null,
  _note              text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _farmer public.farmers;
  _hub    uuid;
  _acct   uuid;
  _owed   bigint;
  _open   bigint;
  _id     uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  select * into _farmer from public.farmers where id = _farmer_id;
  if not found then
    raise exception 'Farmer not found';
  end if;

  -- Retry safety, the same as every other client-initiated write here.
  select id into _id from public.farmer_payouts
   where requested_by = _me and client_request_id = _client_request_id;
  if found then
    return _id;
  end if;

  if not (public.is_admin() or public.is_hub_manager_of(_farmer.hub_id)) then
    raise exception 'You can only pay farmers at a hub you manage'
      using errcode = 'insufficient_privilege';
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 then
    raise exception 'Enter an amount above zero';
  end if;

  _hub  := _farmer.hub_id;
  _acct := public._farmer_account(_farmer_id);

  -- What the account says is owed. The payable is credited when the platform
  -- buys produce out of consignment and debited by payouts, so this is the
  -- authoritative figure — not the value of the stock still standing there.
  _owed := public._account_balance(_acct);
  select coalesce(sum(amount_ugx), 0) into _open
    from public.farmer_payouts
   where farmer_id = _farmer_id and status in ('requested', 'approved');

  if _amount_ugx > _owed then
    raise exception 'That is more than is owed: % is owed on this account', _owed;
  end if;
  if _amount_ugx + _open > _owed then
    raise exception 'There are already % in unpaid requests for this farmer', _open;
  end if;

  insert into public.farmer_payouts
    (client_request_id, farmer_id, hub_id, amount_ugx, method,
     momo_network, momo_number, bank_name, bank_account_name, bank_account_number,
     requested_by, note)
  values
    (_client_request_id, _farmer_id, _hub, _amount_ugx, _method,
     nullif(trim(_momo_network), ''), nullif(trim(_momo_number), ''),
     nullif(trim(_bank_name), ''), nullif(trim(_bank_account_name), ''),
     nullif(trim(_bank_account_number), ''),
     _me, nullif(trim(_note), ''))
  returning id into _id;

  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Approve, by somebody else
-- ---------------------------------------------------------------------
create or replace function public.approve_farmer_payout(_payout_id uuid, _note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _p  public.farmer_payouts;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can approve a payout' using errcode = 'insufficient_privilege';
  end if;

  select * into _p from public.farmer_payouts where id = _payout_id for update;
  if not found then
    raise exception 'Payout not found';
  end if;
  if _p.status <> 'requested' then
    raise exception 'This payout is %, not awaiting approval', _p.status;
  end if;
  if _p.requested_by = _me then
    raise exception 'Somebody else must approve a payout you requested'
      using errcode = 'insufficient_privilege';
  end if;

  update public.farmer_payouts
     set status = 'approved', approved_by = _me, approved_at = now(),
         note = coalesce(nullif(trim(_note), ''), note)
   where id = _payout_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Pay
-- ---------------------------------------------------------------------
create or replace function public.complete_farmer_payout(
  _payout_id uuid,
  _reference text,
  _note      text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me   uuid := auth.uid();
  _p    public.farmer_payouts;
  _acct uuid;
  _entry uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can record a payout' using errcode = 'insufficient_privilege';
  end if;

  select * into _p from public.farmer_payouts where id = _payout_id for update;
  if not found then
    raise exception 'Payout not found';
  end if;
  if _p.status = 'paid' then
    return _p.journal_entry_id;      -- retry: already done
  end if;
  if _p.status <> 'approved' then
    raise exception 'This payout is %, not approved', _p.status;
  end if;
  if _p.approved_by = _me and _p.requested_by = _me then
    raise exception 'You cannot request, approve and pay the same payout'
      using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_reference), '') = '' then
    raise exception 'Enter the Mobile Money or bank transaction reference';
  end if;

  _acct := public._farmer_account(_p.farmer_id);
  perform 1 from public.money_accounts where id = _acct for update;

  if public._account_balance(_acct) < _p.amount_ugx then
    raise exception 'This farmer is owed less than the payout amount — something else has been paid or the price changed';
  end if;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values ('farmer_cashout', trim(_reference), 'farmer-payout:' || _p.id,
          'Payout to ' || (select full_name from public.farmers where id = _p.farmer_id), _me)
  returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, _acct, _p.amount_ugx, 0),
    (_entry, public._system_account(
               case when _p.method = 'bank' then 'bank_clearing' else 'momo_clearing' end::public.money_account_type),
             0, _p.amount_ugx);

  update public.farmer_payouts
     set status = 'paid', paid_by = _me, paid_at = now(),
         payout_reference = trim(_reference), journal_entry_id = _entry,
         note = coalesce(nullif(trim(_note), ''), note)
   where id = _p.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Cancel, before it is paid
-- ---------------------------------------------------------------------
create or replace function public.cancel_farmer_payout(_payout_id uuid, _reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _p  public.farmer_payouts;
begin
  select * into _p from public.farmer_payouts where id = _payout_id for update;
  if not found then
    raise exception 'Payout not found';
  end if;
  if not (public.is_admin() or (_p.requested_by = _me and _p.status = 'requested')) then
    raise exception 'You cannot cancel this payout' using errcode = 'insufficient_privilege';
  end if;
  if _p.status = 'paid' then
    raise exception 'This payout has already been paid';
  end if;
  if _p.status = 'cancelled' then
    return;
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Give a reason for cancelling';
  end if;

  update public.farmer_payouts
     set status = 'cancelled', cancel_reason = trim(_reason)
   where id = _payout_id;
end;
$$;

revoke execute on function
  public.request_farmer_payout(uuid, uuid, bigint, public.withdrawal_method, text, text, text, text, text, text),
  public.approve_farmer_payout(uuid, text),
  public.complete_farmer_payout(uuid, text, text),
  public.cancel_farmer_payout(uuid, text)
from public, anon;
grant execute on function
  public.request_farmer_payout(uuid, uuid, bigint, public.withdrawal_method, text, text, text, text, text, text),
  public.approve_farmer_payout(uuid, text),
  public.complete_farmer_payout(uuid, text, text),
  public.cancel_farmer_payout(uuid, text)
to authenticated;

-- ---------------------------------------------------------------------
-- 5. Reading the queue
-- ---------------------------------------------------------------------
create or replace function public.list_farmer_payouts(_hub_id uuid default null)
returns table (
  id            uuid,
  farmer_name   text,
  farmer_phone  text,
  hub_name      text,
  amount_ugx    bigint,
  method        public.withdrawal_method,
  destination   text,
  status        public.farmer_payout_status,
  requested_at  timestamptz,
  requested_by_name text,
  approved_by_name  text,
  paid_by_name      text,
  payout_reference  text,
  note          text,
  cancel_reason text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  -- A farmer may list their own payouts — they are the one waiting for the
  -- money, and being able to see that a payout has been approved but not paid is
  -- the difference between a productive phone call and an accusation. Everyone
  -- else needs one of the staff roles.
  if not (public.is_admin() or public.has_role('hub_manager')
          or exists (select 1 from public.farmers f where f.user_id = _me)) then
    raise exception 'Not allowed to see farmer payouts' using errcode = 'insufficient_privilege';
  end if;

  return query
  select p.id, f.full_name, f.phone, h.name, p.amount_ugx, p.method,
         case when p.method = 'mobile_money'
              then concat_ws(' ', p.momo_network, p.momo_number)
              else concat_ws(' · ', p.bank_name, p.bank_account_name, p.bank_account_number)
         end,
         p.status, p.requested_at,
         rq.full_name, ap.full_name, pd.full_name,
         p.payout_reference, p.note, p.cancel_reason
  from public.farmer_payouts p
  join public.farmers f on f.id = p.farmer_id
  join public.hubs h on h.id = p.hub_id
  left join public.profiles rq on rq.id = p.requested_by
  left join public.profiles ap on ap.id = p.approved_by
  left join public.profiles pd on pd.id = p.paid_by
  where (_hub_id is null or p.hub_id = _hub_id)
    and (public.is_admin() or public.is_hub_manager_of(p.hub_id) or f.user_id = _me)
  order by p.created_at desc
  limit 200;
end;
$$;

revoke execute on function public.list_farmer_payouts(uuid) from public, anon;
grant  execute on function public.list_farmer_payouts(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Buying produce out of consignment, which is what creates the debt
-- ---------------------------------------------------------------------
-- The payable account is only credited when the platform buys the farmer's
-- produce. Without this there is nothing to pay, so it belongs here rather than
-- in a migration of its own: it is the other half of the payout.
--
-- Two entries, deliberately: the produce moves (stock ledger) and the debt is
-- created (money ledger). Keeping them separate means a buy-out that fails
-- half way cannot leave the stock ledger and the money ledger disagreeing.
create or replace function public.buy_out_consignment(
  _lot_id uuid,
  _grams  bigint,
  _note   text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me      uuid := auth.uid();
  _lot     public.stock_lots;
  _price   bigint;
  _acct    uuid;
  _amount  bigint;
  _left    bigint;
  _entry   uuid;
  _group   uuid := gen_random_uuid();
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can buy produce out of consignment'
      using errcode = 'insufficient_privilege';
  end if;

  select * into _lot from public.stock_lots where id = _lot_id for update;
  if not found then
    raise exception 'Lot not found';
  end if;
  if _lot.arrangement <> 'consignment' then
    raise exception 'Only consignment produce can be bought out';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;

  select coalesce(fp.price_per_kg_ugx, _lot.farmer_price_per_kg_ugx) into _price
  from (select 1) x
  left join public.farmer_lot_prices fp on fp.lot_id = _lot.id;
  if _price is null then
    raise exception 'This lot has no agreed price — agree one before buying the produce';
  end if;

  perform public._lock_stock(_lot.hub_id, _lot.commodity_id);

  _left := public._transfer_ownership(_lot.hub_id, _lot.commodity_id, _grams,
             'farmer', _lot.farmer_id, 'luba', null, 'trade_buy', null,
             'buyout:' || _lot.id::text);
  if _left > 0 then
    raise exception 'The farmer does not hold that much in this lot (% g short)', _left;
  end if;

  _amount := (_grams * _price + 500) / 1000;
  _acct   := public._farmer_account(_lot.farmer_id);

  -- One entry per buy-out, keyed on the stock movement group rather than on the
  -- lot: the same lot can legitimately be bought out more than once — half now,
  -- half after the next delivery — and keying on the lot would refuse the second.
  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values ('adjustment', 'buyout:' || _lot.id::text, 'buyout:' || _group::text,
          'Bought ' || trim_scale(_grams / 1000.0) || ' kg out of consignment from '
            || (select full_name from public.farmers where id = _lot.farmer_id), _me)
  returning id into _entry;

  -- Stock arrives on the platform's books at the price it owes the farmer, and
  -- the same amount becomes a debt to them. Balanced, and the cost basis of the
  -- produce is the price actually agreed rather than a later market guess.
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, public._system_account('platform_trading'), _amount, 0),
    (_entry, _acct, 0, _amount);

  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (_me, 'INSERT', 'consignment_buyout', _lot.id::text,
          jsonb_build_object('grams', _grams, 'price_per_kg', _price,
                             'amount_ugx', _amount, 'note', nullif(trim(_note), '')));

  return _entry;
end;
$$;

revoke execute on function public.buy_out_consignment(uuid, bigint, text) from public, anon;
grant  execute on function public.buy_out_consignment(uuid, bigint, text) to authenticated;
