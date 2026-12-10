-- =====================================================================
-- Luba Commodity Trading Platform — 0003 Core functions
-- Platform settings, price publishing, farmer deliveries, deposits
-- (MoMo + bank proof), quotes, and buy/sell execution.
--
-- ASSUMPTIONS (pending client confirmation, all configurable):
--  * Sell side = platform buy-back at the published sell price.
--  * Each price row has a buy price (investor pays) and a sell price
--    (platform pays investor). Set both equal for a single price.
--  * Flat fee per trade (default UGX 1,000), from platform_settings.
--  * Buy cost rounds UP to the shilling, sell proceeds round DOWN.
--  * Farmer payment is NOT posted here yet (farmer cashout rules open);
--    deliveries record physical stock and the farmer price at the time.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Fix from 0002: the balance check runs at COMMIT as the calling
--    user, and RLS hides other accounts' lines from investors, so a
--    perfectly balanced trade looked unbalanced. Run it as definer.
-- ---------------------------------------------------------------------
alter function public.check_entry_balanced() security definer;

-- ---------------------------------------------------------------------
-- 1. Platform settings (single row)
-- ---------------------------------------------------------------------
create table public.platform_settings (
  id                 boolean primary key default true check (id),
  trade_fee_ugx      bigint  not null default 1000 check (trade_fee_ugx >= 0),
  quote_ttl_seconds  integer not null default 60   check (quote_ttl_seconds between 10 and 600),
  min_trade_grams    bigint  not null default 1000 check (min_trade_grams > 0),
  buying_enabled     boolean not null default true,
  selling_enabled    boolean not null default true,
  updated_at         timestamptz not null default now(),
  updated_by         uuid references public.profiles (id)
);
insert into public.platform_settings default values;

create trigger audit_platform_settings after insert or update on public.platform_settings
  for each row execute function public.audit_row_change();

alter table public.platform_settings enable row level security;
create policy platform_settings_select on public.platform_settings for select to authenticated using (true);
create policy platform_settings_admin_update on public.platform_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.platform_settings from anon;
revoke insert, delete, truncate on public.platform_settings from authenticated;

-- ---------------------------------------------------------------------
-- 2. Prices (append-only history; latest row per commodity is current)
-- ---------------------------------------------------------------------
create table public.commodity_prices (
  id                        bigint generated always as identity primary key,
  commodity_id              uuid not null references public.commodities (id) on delete restrict,
  buy_price_per_kg_ugx      bigint not null check (buy_price_per_kg_ugx > 0),
  sell_price_per_kg_ugx     bigint not null check (sell_price_per_kg_ugx > 0),
  farmer_price_per_kg_ugx   bigint check (farmer_price_per_kg_ugx > 0),
  is_emergency_override     boolean not null default false,
  note                      text,
  published_by              uuid references public.profiles (id),
  published_at              timestamptz not null default now(),
  constraint sell_not_above_buy check (sell_price_per_kg_ugx <= buy_price_per_kg_ugx)
);
create index commodity_prices_latest_idx on public.commodity_prices (commodity_id, published_at desc, id desc);

create trigger commodity_prices_no_update_delete before update or delete on public.commodity_prices
  for each row execute function public.forbid_mutation();
create trigger commodity_prices_no_truncate before truncate on public.commodity_prices
  for each statement execute function public.forbid_mutation();

alter table public.commodity_prices enable row level security;
create policy commodity_prices_select on public.commodity_prices for select to authenticated using (true);
revoke insert, update, delete, truncate on public.commodity_prices from anon, authenticated;
revoke all on public.commodity_prices from anon;

create view public.current_prices
with (security_invoker = true) as
select distinct on (p.commodity_id)
  p.commodity_id, c.code, c.name, c.is_active,
  p.id as price_id, p.buy_price_per_kg_ugx, p.sell_price_per_kg_ugx,
  p.farmer_price_per_kg_ugx, p.published_at
from public.commodity_prices p
join public.commodities c on c.id = p.commodity_id
order by p.commodity_id, p.published_at desc, p.id desc;

-- ---------------------------------------------------------------------
-- 3. Internal helpers
-- ---------------------------------------------------------------------
create or replace function public._system_account(_type public.money_account_type)
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.money_accounts where account_type = _type and owner_id is null;
$$;

create or replace function public._wallet_account(_investor uuid)
returns uuid language sql stable security definer set search_path = ''
as $$
  select id from public.money_accounts
  where account_type = 'investor_wallet' and owner_id = _investor;
$$;

create or replace function public._account_balance(_account uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select case when a.account_type in ('investor_wallet', 'farmer_payable', 'fee_revenue')
              then coalesce(sum(l.credit - l.debit), 0)
              else coalesce(sum(l.debit - l.credit), 0) end::bigint
  from public.money_accounts a
  left join public.journal_lines l on l.account_id = a.id
  where a.id = _account
  group by a.account_type;
$$;

-- grams of a commodity at a hub not owned by any investor
create or replace function public._available_grams(_hub uuid, _commodity uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select coalesce((select sum(grams) from public.stock_movements
                   where hub_id = _hub and commodity_id = _commodity), 0)
       - coalesce((select sum(grams) from public.holding_movements
                   where hub_id = _hub and commodity_id = _commodity), 0);
$$;

create or replace function public._holding_grams(_investor uuid, _hub uuid, _commodity uuid)
returns bigint language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(grams), 0)::bigint from public.holding_movements
  where investor_id = _investor and hub_id = _hub and commodity_id = _commodity;
$$;

-- serialise all stock changes for one hub+commodity within a transaction
create or replace function public._lock_stock(_hub uuid, _commodity uuid)
returns void language sql security definer set search_path = ''
as $$ select pg_advisory_xact_lock(hashtextextended(_hub::text || ':' || _commodity::text, 0)); $$;

-- internal helpers are never callable from the API
revoke execute on function
  public._system_account(public.money_account_type), public._wallet_account(uuid),
  public._account_balance(uuid), public._available_grams(uuid, uuid),
  public._holding_grams(uuid, uuid, uuid), public._lock_stock(uuid, uuid)
from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Publish prices (admin)
-- ---------------------------------------------------------------------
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
declare _id bigint;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can publish prices' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id) then
    raise exception 'Unknown commodity';
  end if;

  insert into public.commodity_prices (
    commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx,
    farmer_price_per_kg_ugx, is_emergency_override, note, published_by)
  values (_commodity_id, _buy_price_per_kg, _sell_price_per_kg,
          _farmer_price_per_kg, _is_emergency, _note, auth.uid())
  returning id into _id;

  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Farmer delivery (hub manager of that hub, or admin)
-- ---------------------------------------------------------------------
create or replace function public.record_farmer_delivery(
  _hub_id uuid,
  _commodity_id uuid,
  _grams bigint,
  _farmer_id uuid default null,
  _quality_grade text default null,
  _reference text default null
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare _id bigint;
begin
  if not (public.is_hub_manager_of(_hub_id) or public.is_admin()) then
    raise exception 'Not allowed to record deliveries at this hub' using errcode = 'insufficient_privilege';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Delivery quantity must be positive';
  end if;
  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id) then
    raise exception 'Unknown commodity';
  end if;
  if _farmer_id is not null and not exists (
       select 1 from public.user_roles where user_id = _farmer_id and role = 'farmer') then
    raise exception 'The selected person is not registered as a farmer';
  end if;

  perform public._lock_stock(_hub_id, _commodity_id);

  insert into public.stock_movements (
    hub_id, commodity_id, grams, movement_type, farmer_id, quality_grade, reference, created_by)
  values (_hub_id, _commodity_id, _grams, 'farmer_delivery', _farmer_id, _quality_grade, _reference, auth.uid())
  returning id into _id;

  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Deposits
-- ---------------------------------------------------------------------

-- 6a. Mobile Money: called ONLY by the payment-callback edge function
--     (service role) after the aggregator confirms the payment.
--     Idempotent: the same provider reference always returns the same entry.
create or replace function public.confirm_momo_deposit(
  _investor_id uuid,
  _amount_ugx bigint,
  _provider text,
  _provider_reference text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _key text := 'momo:' || lower(_provider) || ':' || _provider_reference;
  _entry uuid;
  _wallet uuid;
begin
  if _amount_ugx is null or _amount_ugx <= 0 then
    raise exception 'Deposit amount must be positive';
  end if;
  if coalesce(_provider_reference, '') = '' then
    raise exception 'Provider reference is required';
  end if;

  select id into _entry from public.journal_entries where idempotency_key = _key;
  if found then
    return _entry;   -- already credited; callback retry
  end if;

  _wallet := public._wallet_account(_investor_id);
  if _wallet is null then
    raise exception 'Investor wallet not found';
  end if;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo)
  values ('deposit', _provider_reference, _key, 'Mobile Money deposit via ' || _provider)
  returning id into _entry;

  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, public._system_account('momo_clearing'), _amount_ugx, 0),
    (_entry, _wallet, 0, _amount_ugx);

  return _entry;
exception
  when unique_violation then
    -- a concurrent callback posted it first
    select id into _entry from public.journal_entries where idempotency_key = _key;
    return _entry;
end;
$$;

-- 6b. Bank deposit with proof of payment
create type public.deposit_request_status as enum ('pending', 'approved', 'rejected');

create table public.bank_deposit_requests (
  id                uuid primary key default gen_random_uuid(),
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  amount_ugx        bigint not null check (amount_ugx > 0),
  bank_reference    text not null,
  proof_path        text not null,          -- path in the private storage bucket
  status            public.deposit_request_status not null default 'pending',
  reviewed_by       uuid references public.profiles (id),
  reviewed_at       timestamptz,
  review_note       text,
  journal_entry_id  uuid references public.journal_entries (id),
  created_at        timestamptz not null default now(),
  constraint approved_has_entry check ((status = 'approved') = (journal_entry_id is not null))
);
create unique index bank_deposit_ref_uq on public.bank_deposit_requests (lower(bank_reference))
  where status <> 'rejected';

create trigger audit_bank_deposit_requests after insert or update on public.bank_deposit_requests
  for each row execute function public.audit_row_change();

alter table public.bank_deposit_requests enable row level security;
create policy bank_deposit_select on public.bank_deposit_requests for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
revoke insert, update, delete, truncate on public.bank_deposit_requests from anon, authenticated;
revoke all on public.bank_deposit_requests from anon;

create or replace function public.submit_bank_deposit(
  _amount_ugx bigint, _bank_reference text, _proof_path text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare _id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if public._wallet_account(auth.uid()) is null then
    raise exception 'No wallet on this account';
  end if;
  if coalesce(trim(_bank_reference), '') = '' or coalesce(trim(_proof_path), '') = '' then
    raise exception 'Bank reference and proof of payment are required';
  end if;
  -- proof must live in the investor's own folder
  if split_part(_proof_path, '/', 1) <> auth.uid()::text then
    raise exception 'Invalid proof file path';
  end if;

  insert into public.bank_deposit_requests (investor_id, amount_ugx, bank_reference, proof_path)
  values (auth.uid(), _amount_ugx, trim(_bank_reference), _proof_path)
  returning id into _id;
  return _id;
exception
  when unique_violation then
    raise exception 'This bank reference has already been submitted';
end;
$$;

create or replace function public.review_bank_deposit(
  _request_id uuid, _approve boolean, _note text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _req public.bank_deposit_requests;
  _entry uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review deposits' using errcode = 'insufficient_privilege';
  end if;

  select * into _req from public.bank_deposit_requests where id = _request_id for update;
  if not found then raise exception 'Deposit request not found'; end if;
  if _req.status <> 'pending' then raise exception 'Deposit request already %', _req.status; end if;

  if _approve then
    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('deposit', _req.bank_reference, 'bank:' || _req.id, 'Bank deposit (proof approved)', auth.uid())
    returning id into _entry;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('bank_clearing'), _req.amount_ugx, 0),
      (_entry, public._wallet_account(_req.investor_id), 0, _req.amount_ugx);
  end if;

  update public.bank_deposit_requests
     set status = case when _approve then 'approved' else 'rejected' end::public.deposit_request_status,
         reviewed_by = auth.uid(), reviewed_at = now(), review_note = _note,
         journal_entry_id = _entry
   where id = _request_id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Quotes and trades
-- ---------------------------------------------------------------------
create type public.trade_side as enum ('buy', 'sell');
create type public.quote_status as enum ('open', 'executed', 'expired', 'cancelled');

create table public.trade_quotes (
  id                 uuid primary key default gen_random_uuid(),
  investor_id        uuid not null references public.profiles (id) on delete restrict,
  side               public.trade_side not null,
  commodity_id       uuid not null references public.commodities (id),
  hub_id             uuid not null references public.hubs (id),
  grams              bigint not null check (grams > 0),
  price_id           bigint not null references public.commodity_prices (id),
  price_per_kg_ugx   bigint not null,
  gross_ugx          bigint not null,
  fee_ugx            bigint not null,
  net_ugx            bigint not null,   -- buy: total debited; sell: total credited
  status             public.quote_status not null default 'open',
  expires_at         timestamptz not null,
  executed_at        timestamptz,
  journal_entry_id   uuid references public.journal_entries (id),
  created_at         timestamptz not null default now()
);
create index trade_quotes_investor_idx on public.trade_quotes (investor_id, created_at desc);

alter table public.trade_quotes enable row level security;
create policy trade_quotes_select on public.trade_quotes for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());
revoke insert, update, delete, truncate on public.trade_quotes from anon, authenticated;
revoke all on public.trade_quotes from anon;

-- Investors must be active, KYC-approved and hold an investor role.
create or replace function public._assert_can_trade(_investor uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if _investor is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from public.profiles where id = _investor and is_active and kyc_status = 'approved') then
    raise exception 'Your account must be KYC-approved before trading';
  end if;
  if not exists (select 1 from public.user_roles where user_id = _investor
                 and role in ('investor', 'corporate_investor')) then
    raise exception 'Only investors can trade' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function public._assert_can_trade(uuid) from public, anon, authenticated;

create or replace function public.create_trade_quote(
  _side public.trade_side, _commodity_id uuid, _hub_id uuid, _grams bigint
) returns public.trade_quotes
language plpgsql security definer set search_path = ''
as $$
declare
  _s     public.platform_settings;
  _price public.commodity_prices;
  _ppk   bigint;
  _gross bigint;
  _q     public.trade_quotes;
begin
  perform public._assert_can_trade(auth.uid());
  select * into _s from public.platform_settings;

  if _side = 'buy' and not _s.buying_enabled then raise exception 'Buying is temporarily paused'; end if;
  if _side = 'sell' and not _s.selling_enabled then raise exception 'Selling is temporarily paused'; end if;
  if _grams is null or _grams < _s.min_trade_grams then
    raise exception 'Minimum trade is % kg', (_s.min_trade_grams / 1000.0);
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id and is_active) then
    raise exception 'This commodity is not available for trading';
  end if;
  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;

  select * into _price from public.commodity_prices
  where commodity_id = _commodity_id order by published_at desc, id desc limit 1;
  if not found then raise exception 'No price has been published for this commodity'; end if;

  if _side = 'buy' then
    if public._available_grams(_hub_id, _commodity_id) < _grams then
      raise exception 'Not enough stock available at this hub';
    end if;
    _ppk   := _price.buy_price_per_kg_ugx;
    _gross := (_ppk * _grams + 999) / 1000;           -- round up
  else
    if public._holding_grams(auth.uid(), _hub_id, _commodity_id) < _grams then
      raise exception 'You do not hold that much at this hub';
    end if;
    _ppk   := _price.sell_price_per_kg_ugx;
    _gross := (_ppk * _grams) / 1000;                 -- round down
    if _gross <= _s.trade_fee_ugx then
      raise exception 'Sale value must be more than the transaction fee';
    end if;
  end if;

  insert into public.trade_quotes (
    investor_id, side, commodity_id, hub_id, grams, price_id, price_per_kg_ugx,
    gross_ugx, fee_ugx, net_ugx, expires_at)
  values (
    auth.uid(), _side, _commodity_id, _hub_id, _grams, _price.id, _ppk,
    _gross, _s.trade_fee_ugx,
    case when _side = 'buy' then _gross + _s.trade_fee_ugx else _gross - _s.trade_fee_ugx end,
    now() + make_interval(secs => _s.quote_ttl_seconds))
  returning * into _q;

  return _q;
end;
$$;

create or replace function public.execute_trade_quote(_quote_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _q      public.trade_quotes;
  _wallet uuid;
  _entry  uuid;
begin
  perform public._assert_can_trade(auth.uid());

  select * into _q from public.trade_quotes where id = _quote_id for update;
  if not found or _q.investor_id <> auth.uid() then
    raise exception 'Quote not found';
  end if;
  if _q.status = 'executed' then
    return _q.journal_entry_id;   -- double-click / retry: already done
  end if;
  if _q.status <> 'open' then
    raise exception 'This quote is %', _q.status;
  end if;
  if _q.expires_at < now() then
    update public.trade_quotes set status = 'expired' where id = _q.id;
    raise exception 'Quote expired — please get a new price';
  end if;

  _wallet := public._wallet_account(_q.investor_id);

  -- lock order everywhere: wallet row, then stock advisory lock
  perform 1 from public.money_accounts where id = _wallet for update;
  perform public._lock_stock(_q.hub_id, _q.commodity_id);

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values (
    case when _q.side = 'buy' then 'trade_buy' else 'trade_sell' end::public.journal_entry_type,
    _q.id::text, 'quote:' || _q.id,
    initcap(_q.side::text) || ' ' || (_q.grams / 1000.0) || ' kg', auth.uid())
  returning id into _entry;

  if _q.side = 'buy' then
    if public._account_balance(_wallet) < _q.net_ugx then
      raise exception 'Insufficient wallet balance';
    end if;
    if public._available_grams(_q.hub_id, _q.commodity_id) < _q.grams then
      raise exception 'Not enough stock available at this hub';
    end if;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, _wallet, _q.net_ugx, 0),
      (_entry, public._system_account('platform_trading'), 0, _q.gross_ugx);
    if _q.fee_ugx > 0 then
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      values (_entry, public._system_account('fee_revenue'), 0, _q.fee_ugx);
    end if;

    insert into public.holding_movements (investor_id, commodity_id, hub_id, grams, movement_type, journal_entry_id, reference, created_by)
    values (_q.investor_id, _q.commodity_id, _q.hub_id, _q.grams, 'buy', _entry, _q.id::text, auth.uid());
  else
    if public._holding_grams(_q.investor_id, _q.hub_id, _q.commodity_id) < _q.grams then
      raise exception 'You no longer hold that much at this hub';
    end if;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('platform_trading'), _q.gross_ugx, 0),
      (_entry, _wallet, 0, _q.net_ugx);
    if _q.fee_ugx > 0 then
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      values (_entry, public._system_account('fee_revenue'), 0, _q.fee_ugx);
    end if;

    insert into public.holding_movements (investor_id, commodity_id, hub_id, grams, movement_type, journal_entry_id, reference, created_by)
    values (_q.investor_id, _q.commodity_id, _q.hub_id, -_q.grams, 'sell', _entry, _q.id::text, auth.uid());
  end if;

  update public.trade_quotes
     set status = 'executed', executed_at = now(), journal_entry_id = _entry
   where id = _q.id;

  return _entry;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Read helpers for the app
-- ---------------------------------------------------------------------
-- Available stock per hub/commodity: totals only, no investor detail.
create or replace function public.get_available_stock()
returns table (hub_id uuid, commodity_id uuid, available_grams bigint)
language sql stable security definer set search_path = ''
as $$
  select s.hub_id, s.commodity_id,
         (s.grams - coalesce(h.grams, 0))::bigint
  from (select hub_id, commodity_id, sum(grams) grams from public.stock_movements group by 1, 2) s
  left join (select hub_id, commodity_id, sum(grams) grams from public.holding_movements group by 1, 2) h
    using (hub_id, commodity_id);
$$;

create or replace function public.get_my_wallet_balance()
returns bigint language sql stable security definer set search_path = ''
as $$ select coalesce(public._account_balance(public._wallet_account(auth.uid())), 0); $$;

-- ---------------------------------------------------------------------
-- 9. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.publish_price(uuid, bigint, bigint, bigint, boolean, text),
  public.record_farmer_delivery(uuid, uuid, bigint, uuid, text, text),
  public.confirm_momo_deposit(uuid, bigint, text, text),
  public.submit_bank_deposit(bigint, text, text),
  public.review_bank_deposit(uuid, boolean, text),
  public.create_trade_quote(public.trade_side, uuid, uuid, bigint),
  public.execute_trade_quote(uuid),
  public.get_available_stock(),
  public.get_my_wallet_balance()
from public, anon;

grant execute on function
  public.publish_price(uuid, bigint, bigint, bigint, boolean, text),
  public.record_farmer_delivery(uuid, uuid, bigint, uuid, text, text),
  public.submit_bank_deposit(bigint, text, text),
  public.review_bank_deposit(uuid, boolean, text),
  public.create_trade_quote(public.trade_side, uuid, uuid, bigint),
  public.execute_trade_quote(uuid),
  public.get_available_stock(),
  public.get_my_wallet_balance()
to authenticated;

-- MoMo confirmation: service role (edge function) only
revoke execute on function public.confirm_momo_deposit(uuid, bigint, text, text) from authenticated;
grant execute on function public.confirm_momo_deposit(uuid, bigint, text, text) to service_role;
