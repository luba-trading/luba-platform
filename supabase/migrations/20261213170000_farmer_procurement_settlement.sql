-- Farmer procurement & settlement (BUSINESS_DECISIONS 2.2, 2.3)
-- ============================================================
-- Adds:
-- 1) Outright credit obligations: Luba receives/owns produce now but owes the
--    farmer under recorded credit terms (amount, due date, payment history).
-- 2) Consignment advances: cash paid to farmer before sale; recovered in
--    settlement calculation.
-- 3) Settlement summary for a farmer (consignment owed, outright credit,
--    advances, payments, net payable).
--
-- Ledger rules:
-- - Outright credit recorded: Dr platform_trading, Cr farmer_payable.
-- - Advance disbursed:        Dr farmer_payable (advance/receivable), Cr momo/bank clearing.
-- - Obligation payment:       Dr farmer_payable, Cr momo/bank clearing.
-- Existing buy_out_consignment and farmer payout flows remain valid.

create type public.farmer_obligation_kind as enum ('outright_credit', 'consignment_advance');

create type public.farmer_obligation_status as enum ('open', 'partially_settled', 'settled', 'cancelled');

create table public.farmer_obligations (
  id                uuid primary key default gen_random_uuid(),
  kind              public.farmer_obligation_kind not null,
  farmer_id         uuid not null references public.farmers (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id) on delete restrict,
  lot_id            uuid references public.stock_lots (id) on delete restrict,
  commodity_id      uuid references public.commodities (id) on delete restrict,
  principal_ugx     bigint not null check (principal_ugx > 0),
  amount_settled_ugx bigint not null default 0 check (amount_settled_ugx >= 0),
  due_date          date,
  status            public.farmer_obligation_status not null default 'open',
  note              text,
  reference         text,
  created_by        uuid not null references public.profiles (id) on delete restrict,
  created_at        timestamptz not null default now(),
  cancelled_by      uuid references public.profiles (id) on delete restrict,
  cancelled_at      timestamptz,
  cancel_reason     text,
  journal_entry_id  uuid references public.journal_entries (id) on delete restrict,
  constraint farmer_obligations_settled_le_principal check (amount_settled_ugx <= principal_ugx),
  constraint farmer_obligations_lot_required_for_credit check (
    kind <> 'outright_credit' or lot_id is not null
  ),
  constraint farmer_obligations_cancel_reason check (
    status <> 'cancelled' or nullif(trim(cancel_reason), '') is not null
  )
);

create unique index farmer_obligations_one_credit_per_lot
  on public.farmer_obligations (lot_id)
  where kind = 'outright_credit' and status <> 'cancelled';

create index farmer_obligations_farmer_idx on public.farmer_obligations (farmer_id, created_at desc);
create index farmer_obligations_hub_idx on public.farmer_obligations (hub_id, created_at desc);
create index farmer_obligations_status_idx on public.farmer_obligations (status, created_at desc);

create table public.farmer_obligation_payments (
  id                uuid primary key default gen_random_uuid(),
  obligation_id     uuid not null references public.farmer_obligations (id) on delete restrict,
  farmer_id         uuid not null references public.farmers (id) on delete restrict,
  amount_ugx        bigint not null check (amount_ugx > 0),
  method            public.withdrawal_method not null,
  momo_network      text,
  momo_number       text,
  bank_name         text,
  bank_account_number text,
  reference         text,
  note              text,
  recorded_by       uuid not null references public.profiles (id) on delete restrict,
  recorded_at       timestamptz not null default now(),
  journal_entry_id  uuid references public.journal_entries (id) on delete restrict,
  constraint farmer_obligation_payments_destination_matches_method check (
    case method
      when 'mobile_money' then momo_network is not null and momo_number is not null
                              and bank_name is null and bank_account_number is null
      when 'bank' then bank_name is not null and bank_account_number is not null
                       and momo_network is null and momo_number is null
    end
  )
);

create index farmer_obligation_payments_obligation_idx
  on public.farmer_obligation_payments (obligation_id, recorded_at desc);

alter table public.farmer_obligations enable row level security;
alter table public.farmer_obligation_payments enable row level security;

create policy farmer_obligations_select on public.farmer_obligations
  for select to authenticated
  using (
    public.can_read_all()
    or public.is_hub_manager_of(hub_id)
    or exists (select 1 from public.farmers f where f.id = farmer_id and f.user_id = auth.uid())
  );

create policy farmer_obligation_payments_select on public.farmer_obligation_payments
  for select to authenticated
  using (
    public.can_read_all()
    or exists (select 1 from public.farmers f where f.id = farmer_id and f.user_id = auth.uid())
    or exists (
      select 1 from public.farmer_obligations o
      where o.id = obligation_id and public.is_hub_manager_of(o.hub_id)
    )
  );

revoke insert, update, delete, truncate on public.farmer_obligations, public.farmer_obligation_payments from anon, authenticated;
revoke all on public.farmer_obligations, public.farmer_obligation_payments from anon;
grant select on public.farmer_obligations, public.farmer_obligation_payments to authenticated;

create trigger farmer_obligations_no_delete before delete on public.farmer_obligations
  for each row execute function public.forbid_mutation();
create trigger farmer_obligations_no_truncate before truncate on public.farmer_obligations
  for each statement execute function public.forbid_mutation();
create trigger audit_farmer_obligations after insert or update on public.farmer_obligations
  for each row execute function public.audit_row_change();

create trigger farmer_obligation_payments_no_delete before delete on public.farmer_obligation_payments
  for each row execute function public.forbid_mutation();
create trigger farmer_obligation_payments_no_truncate before truncate on public.farmer_obligation_payments
  for each statement execute function public.forbid_mutation();
create trigger audit_farmer_obligation_payments after insert or update on public.farmer_obligation_payments
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- Record outright credit terms for an outright lot
-- ---------------------------------------------------------------------
create or replace function public.record_outright_credit(
  _lot_id uuid,
  _due_date date default null,
  _note text default null,
  _reference text default null
) returns public.farmer_obligations
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _lot public.stock_lots;
  _amount bigint;
  _acct uuid;
  _entry uuid;
  _existing public.farmer_obligations;
  _row public.farmer_obligations;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;

  if not (public.is_admin() or public.is_hub_manager_of(_lot.hub_id)) then
    raise exception 'You can only record credit terms at a hub you manage' using errcode = 'insufficient_privilege';
  end if;
  if _lot.arrangement <> 'outright' then
    raise exception 'Only outright purchases can be recorded as farmer credit';
  end if;
  if _lot.farmer_id is null then
    raise exception 'This lot has no farmer';
  end if;
  if _lot.farmer_price_per_kg_ugx is null or _lot.farmer_price_per_kg_ugx <= 0 then
    raise exception 'Set the farmer price on the lot before recording credit terms';
  end if;

  select * into _existing
  from public.farmer_obligations
  where lot_id = _lot_id and kind = 'outright_credit' and status <> 'cancelled'
  limit 1;
  if found then
    return _existing;
  end if;

  -- Amount owed for accepted produce at agreed price (per-lot rounding).
  _amount := (_lot.accepted_grams * _lot.farmer_price_per_kg_ugx + 500) / 1000;
  if _amount <= 0 then
    raise exception 'The accepted quantity and price do not produce a payable amount';
  end if;

  _acct := public._farmer_account(_lot.farmer_id);
  perform 1 from public.money_accounts where id = _acct for update;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values (
    'adjustment',
    coalesce(nullif(trim(_reference), ''), 'outright-credit:' || _lot.id::text),
    'outright-credit:' || _lot.id::text,
    'Outright credit owed for lot ' || _lot.lot_code,
    _me
  ) returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, public._system_account('platform_trading'), _amount, 0),
    (_entry, _acct, 0, _amount);

  insert into public.farmer_obligations (
    kind, farmer_id, hub_id, lot_id, commodity_id, principal_ugx, due_date, status,
    note, reference, created_by, journal_entry_id
  ) values (
    'outright_credit', _lot.farmer_id, _lot.hub_id, _lot.id, _lot.commodity_id, _amount, _due_date, 'open',
    nullif(trim(_note), ''), nullif(trim(_reference), ''), _me, _entry
  ) returning * into _row;

  return _row;
end;
$$;

revoke all on function public.record_outright_credit(uuid, date, text, text) from public, anon, authenticated;
grant execute on function public.record_outright_credit(uuid, date, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Record consignment advance (cash paid before sale; recovered in settlement)
-- ---------------------------------------------------------------------
create or replace function public.record_consignment_advance(
  _farmer_id uuid,
  _hub_id uuid,
  _amount_ugx bigint,
  _lot_id uuid default null,
  _due_date date default null,
  _method public.withdrawal_method default 'mobile_money',
  _momo_network text default null,
  _momo_number text default null,
  _bank_name text default null,
  _bank_account_number text default null,
  _reference text default null,
  _note text default null
) returns public.farmer_obligations
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _farmer public.farmers;
  _lot public.stock_lots;
  _acct uuid;
  _entry uuid;
  _row public.farmer_obligations;
  _ref text := nullif(trim(coalesce(_reference, '')), '');
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not (public.is_admin() or public.is_hub_manager_of(_hub_id)) then
    raise exception 'You can only record advances at a hub you manage' using errcode = 'insufficient_privilege';
  end if;

  select * into _farmer from public.farmers where id = _farmer_id;
  if not found then raise exception 'Farmer not found'; end if;

  if _lot_id is not null then
    select * into _lot from public.stock_lots where id = _lot_id;
    if not found then raise exception 'Lot not found'; end if;
    if _lot.farmer_id is distinct from _farmer_id then
      raise exception 'The selected lot belongs to a different farmer';
    end if;
    if _lot.arrangement <> 'consignment' then
      raise exception 'Advances can only be linked to consignment lots';
    end if;
  end if;

  if _amount_ugx is null or _amount_ugx <= 0 then
    raise exception 'Enter an amount above zero';
  end if;
  if _ref is null then
    raise exception 'Enter the payment reference for the advance';
  end if;

  if _method = 'mobile_money' then
    if nullif(trim(coalesce(_momo_network, '')), '') is null or nullif(trim(coalesce(_momo_number, '')), '') is null then
      raise exception 'Mobile money network and number are required';
    end if;
  else
    if nullif(trim(coalesce(_bank_name, '')), '') is null or nullif(trim(coalesce(_bank_account_number, '')), '') is null then
      raise exception 'Bank name and account number are required';
    end if;
  end if;

  _acct := public._farmer_account(_farmer_id);
  perform 1 from public.money_accounts where id = _acct for update;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values (
    'farmer_cashout',
    _ref,
    'farmer-advance:' || _farmer_id::text || ':' || md5(_ref || ':' || _amount_ugx::text),
    'Consignment advance to ' || _farmer.full_name,
    _me
  ) returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, _acct, _amount_ugx, 0),
    (_entry, public._system_account(case when _method = 'bank' then 'bank_clearing' else 'momo_clearing' end::public.money_account_type),
             0, _amount_ugx);

  insert into public.farmer_obligations (
    kind, farmer_id, hub_id, lot_id, commodity_id, principal_ugx, amount_settled_ugx,
    due_date, status, note, reference, created_by, journal_entry_id
  ) values (
    'consignment_advance', _farmer_id, coalesce(_lot.hub_id, _hub_id), _lot_id, _lot.commodity_id,
    _amount_ugx, 0, _due_date, 'open',
    nullif(trim(_note), ''), _ref, _me, _entry
  ) returning * into _row;

  -- Record the disbursement as an obligation payment record for history.
  insert into public.farmer_obligation_payments (
    obligation_id, farmer_id, amount_ugx, method, momo_network, momo_number,
    bank_name, bank_account_number, reference, note, recorded_by, journal_entry_id
  ) values (
    _row.id, _farmer_id, _amount_ugx, _method,
    nullif(trim(coalesce(_momo_network, '')), ''),
    nullif(trim(coalesce(_momo_number, '')), ''),
    nullif(trim(coalesce(_bank_name, '')), ''),
    nullif(trim(coalesce(_bank_account_number, '')), ''),
    _ref, nullif(trim(_note), ''), _me, _entry
  );

  return _row;
end;
$$;

revoke all on function public.record_consignment_advance(uuid, uuid, bigint, uuid, date, public.withdrawal_method, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_consignment_advance(uuid, uuid, bigint, uuid, date, public.withdrawal_method, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Record a payment against an outright credit obligation (cash out to farmer)
-- ---------------------------------------------------------------------
create or replace function public.pay_farmer_obligation(
  _obligation_id uuid,
  _amount_ugx bigint,
  _method public.withdrawal_method,
  _momo_network text default null,
  _momo_number text default null,
  _bank_name text default null,
  _bank_account_number text default null,
  _reference text default null,
  _note text default null
) returns public.farmer_obligations
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o public.farmer_obligations;
  _acct uuid;
  _entry uuid;
  _ref text := nullif(trim(coalesce(_reference, '')), '');
  _remaining bigint;
  _row public.farmer_obligations;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.is_admin() then
    raise exception 'Only platform admins can record obligation payments' using errcode = 'insufficient_privilege';
  end if;

  select * into _o from public.farmer_obligations where id = _obligation_id for update;
  if not found then raise exception 'Obligation not found'; end if;
  if _o.kind <> 'outright_credit' then
    raise exception 'Only outright credit obligations are paid through this action; advances are recovered in settlement';
  end if;
  if _o.status not in ('open', 'partially_settled') then
    raise exception 'This obligation is %', _o.status;
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 then
    raise exception 'Enter an amount above zero';
  end if;
  if _ref is null then
    raise exception 'Enter the payment reference';
  end if;

  _remaining := _o.principal_ugx - _o.amount_settled_ugx;
  if _amount_ugx > _remaining then
    raise exception 'Payment exceeds the outstanding amount (% UGX remaining)', _remaining;
  end if;

  if _method = 'mobile_money' then
    if nullif(trim(coalesce(_momo_network, '')), '') is null or nullif(trim(coalesce(_momo_number, '')), '') is null then
      raise exception 'Mobile money network and number are required';
    end if;
  else
    if nullif(trim(coalesce(_bank_name, '')), '') is null or nullif(trim(coalesce(_bank_account_number, '')), '') is null then
      raise exception 'Bank name and account number are required';
    end if;
  end if;

  _acct := public._farmer_account(_o.farmer_id);
  perform 1 from public.money_accounts where id = _acct for update;

  if public._account_balance(_acct) < _amount_ugx then
    raise exception 'Farmer payable balance is lower than this payment amount';
  end if;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values (
    'farmer_cashout',
    _ref,
    'farmer-obligation-payment:' || _o.id::text || ':' || md5(_ref || ':' || _amount_ugx::text),
    'Payment against farmer obligation',
    _me
  ) returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, _acct, _amount_ugx, 0),
    (_entry, public._system_account(case when _method = 'bank' then 'bank_clearing' else 'momo_clearing' end::public.money_account_type),
             0, _amount_ugx);

  insert into public.farmer_obligation_payments (
    obligation_id, farmer_id, amount_ugx, method, momo_network, momo_number,
    bank_name, bank_account_number, reference, note, recorded_by, journal_entry_id
  ) values (
    _o.id, _o.farmer_id, _amount_ugx, _method,
    nullif(trim(coalesce(_momo_network, '')), ''),
    nullif(trim(coalesce(_momo_number, '')), ''),
    nullif(trim(coalesce(_bank_name, '')), ''),
    nullif(trim(coalesce(_bank_account_number, '')), ''),
    _ref, nullif(trim(_note), ''), _me, _entry
  );

  update public.farmer_obligations
     set amount_settled_ugx = amount_settled_ugx + _amount_ugx,
         status = case when amount_settled_ugx + _amount_ugx >= principal_ugx then 'settled'::public.farmer_obligation_status
                       else 'partially_settled'::public.farmer_obligation_status end
   where id = _o.id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.pay_farmer_obligation(uuid, bigint, public.withdrawal_method, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.pay_farmer_obligation(uuid, bigint, public.withdrawal_method, text, text, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------
-- Recover/settle a consignment advance (accounting offset; no cash movement)
-- ---------------------------------------------------------------------
create or replace function public.recover_consignment_advance(
  _obligation_id uuid,
  _amount_ugx bigint default null,
  _note text default null
) returns public.farmer_obligations
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o public.farmer_obligations;
  _remaining bigint;
  _amount bigint;
  _row public.farmer_obligations;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _o from public.farmer_obligations where id = _obligation_id for update;
  if not found then raise exception 'Obligation not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_o.hub_id)) then
    raise exception 'You can only recover advances at a hub you manage' using errcode = 'insufficient_privilege';
  end if;
  if _o.kind <> 'consignment_advance' then
    raise exception 'Only consignment advances are recovered through this action';
  end if;
  if _o.status not in ('open', 'partially_settled') then
    raise exception 'This advance is %', _o.status;
  end if;

  _remaining := _o.principal_ugx - _o.amount_settled_ugx;
  _amount := coalesce(_amount_ugx, _remaining);
  if _amount is null or _amount <= 0 then
    raise exception 'Enter an amount above zero';
  end if;
  if _amount > _remaining then
    raise exception 'Recovery exceeds the outstanding advance (% UGX remaining)', _remaining;
  end if;

  update public.farmer_obligations
     set amount_settled_ugx = amount_settled_ugx + _amount,
         status = case when amount_settled_ugx + _amount >= principal_ugx then 'settled'::public.farmer_obligation_status
                       else 'partially_settled'::public.farmer_obligation_status end,
         note = coalesce(nullif(trim(_note), ''), note)
   where id = _o.id
  returning * into _row;

  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (_me, 'INSERT', 'farmer_advance_recovery', _o.id::text,
          jsonb_build_object('amount_ugx', _amount, 'note', nullif(trim(_note), '')));

  return _row;
end;
$$;

revoke all on function public.recover_consignment_advance(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.recover_consignment_advance(uuid, bigint, text) to authenticated;

-- ---------------------------------------------------------------------
-- List obligations
-- ---------------------------------------------------------------------
create or replace function public.list_farmer_obligations(
  _farmer_id uuid default null,
  _hub_id uuid default null,
  _kind public.farmer_obligation_kind default null,
  _status public.farmer_obligation_status default null,
  _limit integer default 200
) returns table (
  id uuid,
  kind public.farmer_obligation_kind,
  farmer_id uuid,
  farmer_name text,
  hub_id uuid,
  hub_name text,
  lot_id uuid,
  lot_code text,
  commodity_id uuid,
  commodity_name text,
  principal_ugx bigint,
  amount_settled_ugx bigint,
  outstanding_ugx bigint,
  due_date date,
  status public.farmer_obligation_status,
  note text,
  reference text,
  created_by uuid,
  created_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    o.id, o.kind, o.farmer_id, f.full_name as farmer_name,
    o.hub_id, h.name as hub_name,
    o.lot_id, l.lot_code,
    o.commodity_id, c.name as commodity_name,
    o.principal_ugx, o.amount_settled_ugx,
    (o.principal_ugx - o.amount_settled_ugx) as outstanding_ugx,
    o.due_date, o.status, o.note, o.reference, o.created_by, o.created_at,
    o.cancelled_at, o.cancel_reason
  from public.farmer_obligations o
  join public.farmers f on f.id = o.farmer_id
  join public.hubs h on h.id = o.hub_id
  left join public.stock_lots l on l.id = o.lot_id
  left join public.commodities c on c.id = o.commodity_id
  where (_farmer_id is null or o.farmer_id = _farmer_id)
    and (_hub_id is null or o.hub_id = _hub_id)
    and (_kind is null or o.kind = _kind)
    and (_status is null or o.status = _status)
    and (
      public.can_read_all()
      or public.is_hub_manager_of(o.hub_id)
      or f.user_id = _me
    )
  order by o.created_at desc
  limit least(greatest(coalesce(_limit, 200), 1), 500);
end;
$$;

revoke all on function public.list_farmer_obligations(uuid, uuid, public.farmer_obligation_kind, public.farmer_obligation_status, integer) from public, anon;
grant execute on function public.list_farmer_obligations(uuid, uuid, public.farmer_obligation_kind, public.farmer_obligation_status, integer) to authenticated;

-- ---------------------------------------------------------------------
-- Farmer settlement summary (one farmer)
-- ---------------------------------------------------------------------
create or replace function public.get_farmer_settlement_summary(_farmer_id uuid)
returns table (
  farmer_id uuid,
  farmer_name text,
  farmer_payable_balance_ugx bigint,
  consignment_priced_value_ugx bigint,
  consignment_unpriced_lots integer,
  outright_credit_outstanding_ugx bigint,
  consignment_advance_outstanding_ugx bigint,
  net_amount_due_to_farmer_ugx bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _farmer public.farmers;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  select * into _farmer from public.farmers f where f.id = _farmer_id;
  if not found then raise exception 'Farmer not found'; end if;

  if not (
    public.can_read_all()
    or public.has_role('hub_manager')
    or _farmer.user_id = _me
  ) then
    raise exception 'Not allowed to see this farmer settlement' using errcode = 'insufficient_privilege';
  end if;

  return query
  with consignment as (
    select
      coalesce(sum(case when h.ppk is not null then (h.grams * h.ppk + 500) / 1000 else 0 end), 0)::bigint as priced_value_ugx,
      count(distinct case when h.ppk is null then h.lot_id end)::integer as unpriced_lots
    from (
      select l.id as lot_id,
             coalesce(sum(m.grams), 0)::bigint as grams,
             coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx) as ppk
      from public.stock_lots l
      left join public.lot_movements m
        on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
      left join public.farmer_lot_prices fp on fp.lot_id = l.id
      where l.arrangement = 'consignment'
        and l.farmer_id = _farmer_id
      group by l.id, l.farmer_price_per_kg_ugx, fp.price_per_kg_ugx
      having coalesce(sum(m.grams), 0) > 0
    ) h
  ),
  obligations as (
    select
      coalesce(sum(case when o.kind = 'outright_credit' and o.status in ('open','partially_settled')
        then o.principal_ugx - o.amount_settled_ugx else 0 end), 0)::bigint as outright_outstanding_ugx,
      coalesce(sum(case when o.kind = 'consignment_advance' and o.status in ('open','partially_settled')
        then o.principal_ugx - o.amount_settled_ugx else 0 end), 0)::bigint as advance_outstanding_ugx
    from public.farmer_obligations o
    where o.farmer_id = _farmer_id
      and o.status <> 'cancelled'
  ),
  acct as (
    select coalesce((
      select public._account_balance(a.id)
      from public.money_accounts a
      where a.account_type = 'farmer_payable' and a.farmer_id = _farmer_id
    ), 0)::bigint as balance_ugx
  )
  select
    _farmer.id,
    _farmer.full_name,
    acct.balance_ugx,
    consignment.priced_value_ugx,
    consignment.unpriced_lots,
    obligations.outright_outstanding_ugx,
    obligations.advance_outstanding_ugx,
    -- Ledger balance is the posted truth (includes credited outright/buyout obligations and
    -- debited payouts/advances). Outstanding-advance/credit fields are tracking breakdowns.
    acct.balance_ugx::bigint
  from consignment, obligations, acct;
end;
$$;

revoke all on function public.get_farmer_settlement_summary(uuid) from public, anon;
grant execute on function public.get_farmer_settlement_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- List obligation payments
-- ---------------------------------------------------------------------
create or replace function public.list_farmer_obligation_payments(
  _obligation_id uuid default null,
  _farmer_id uuid default null,
  _limit integer default 200
) returns table (
  id uuid,
  obligation_id uuid,
  kind public.farmer_obligation_kind,
  farmer_id uuid,
  farmer_name text,
  amount_ugx bigint,
  method public.withdrawal_method,
  reference text,
  note text,
  recorded_by uuid,
  recorded_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    p.id, p.obligation_id, o.kind, p.farmer_id, f.full_name,
    p.amount_ugx, p.method, p.reference, p.note, p.recorded_by, p.recorded_at
  from public.farmer_obligation_payments p
  join public.farmer_obligations o on o.id = p.obligation_id
  join public.farmers f on f.id = p.farmer_id
  where (_obligation_id is null or p.obligation_id = _obligation_id)
    and (_farmer_id is null or p.farmer_id = _farmer_id)
    and (
      public.can_read_all()
      or public.is_hub_manager_of(o.hub_id)
      or f.user_id = _me
    )
  order by p.recorded_at desc
  limit least(greatest(coalesce(_limit, 200), 1), 500);
end;
$$;

revoke all on function public.list_farmer_obligation_payments(uuid, uuid, integer) from public, anon;
grant execute on function public.list_farmer_obligation_payments(uuid, uuid, integer) to authenticated;
