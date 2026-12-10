-- =====================================================================
-- Luba Commodity Trading Platform — 0002 Foundation schema
-- Roles & profiles, commodities & hubs, money ledger (double-entry),
-- holdings ledger, hub stock ledger, audit log, append-only protections.
--
-- Units: money = UGX whole shillings (bigint); weight = grams (bigint).
-- Ledger tables are append-only. Writes happen only through
-- SECURITY DEFINER functions added in later migrations.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Enums
-- ---------------------------------------------------------------------
create type public.app_role as enum (
  'investor', 'corporate_investor', 'farmer', 'hub_manager',
  'platform_admin', 'marketing_agent', 'bulk_buyer', 'auditor'
);

create type public.kyc_status as enum (
  'not_submitted', 'pending', 'approved', 'rejected'
);

-- Money account types. "credit-normal" accounts (what the platform owes
-- or has earned) grow with credits; "debit-normal" accounts (money the
-- platform holds) grow with debits.
create type public.money_account_type as enum (
  'investor_wallet',   -- credit-normal: platform owes the investor
  'farmer_payable',    -- credit-normal: platform owes the farmer
  'fee_revenue',       -- credit-normal: platform income
  'platform_trading',  -- debit-normal: platform's own commodity trading position
  'momo_clearing',     -- debit-normal: money held at the MoMo aggregator
  'bank_clearing',     -- debit-normal: money held in the trust/escrow bank account
  'suspense'           -- debit-normal: unmatched items pending investigation
);

create type public.journal_entry_type as enum (
  'deposit', 'withdrawal', 'trade_buy', 'trade_sell', 'fee',
  'farmer_cashout', 'adjustment', 'reversal'
);

create type public.holding_movement_type as enum (
  'buy', 'sell', 'storage_loss', 'collection', 'adjustment', 'reversal'
);

create type public.stock_movement_type as enum (
  'farmer_delivery',   -- grain arrives at hub (+)
  'investor_collection', -- investor takes grain away (-)
  'bulk_sale_dispatch',  -- sold to a bulk buyer and dispatched (-)
  'count_adjustment',  -- physical count correction (+/-)
  'reversal'
);

-- ---------------------------------------------------------------------
-- 2. Append-only guard
-- ---------------------------------------------------------------------
create or replace function public.forbid_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Table % is append-only: % is not allowed. Post a reversing entry instead.',
    tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Profiles & roles
-- ---------------------------------------------------------------------
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete restrict,
  full_name    text,
  phone        text unique,
  email        text,
  kyc_status   public.kyc_status not null default 'not_submitted',
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Roles live in their own table so a user can never grant themselves a
-- role by editing their profile. A user may hold more than one role.
create table public.user_roles (
  user_id     uuid not null references public.profiles (id) on delete restrict,
  role        public.app_role not null,
  granted_by  uuid references public.profiles (id),
  granted_at  timestamptz not null default now(),
  primary key (user_id, role)
);

-- ---------------------------------------------------------------------
-- 4. Role helpers (used by RLS). SECURITY DEFINER so they can read
--    user_roles without recursing through its own RLS policies.
-- ---------------------------------------------------------------------
create or replace function public.has_role(_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = auth.uid()
      and ur.role = _role
      and p.is_active
  );
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.has_role('platform_admin'); $$;

create or replace function public.is_auditor()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.has_role('auditor'); $$;

-- Admins and auditors can read everything (auditors read-only).
create or replace function public.can_read_all()
returns boolean language sql stable security definer set search_path = ''
as $$ select public.has_role('platform_admin') or public.has_role('auditor'); $$;

-- ---------------------------------------------------------------------
-- 5. Commodities & hubs
-- ---------------------------------------------------------------------
create table public.commodities (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9_]{2,20}$'),
  name        text not null,
  is_active   boolean not null default false,  -- tradeable only when activated
  created_at  timestamptz not null default now()
);

create table public.hubs (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[A-Z0-9_-]{2,20}$'),
  name        text not null,
  district    text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create table public.hub_managers (
  hub_id      uuid not null references public.hubs (id) on delete restrict,
  user_id     uuid not null references public.profiles (id) on delete restrict,
  assigned_at timestamptz not null default now(),
  primary key (hub_id, user_id)
);

create or replace function public.is_hub_manager_of(_hub_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.has_role('hub_manager') and exists (
    select 1 from public.hub_managers hm
    where hm.hub_id = _hub_id and hm.user_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------
-- 6. Money ledger (double-entry)
-- ---------------------------------------------------------------------
create table public.money_accounts (
  id            uuid primary key default gen_random_uuid(),
  account_type  public.money_account_type not null,
  owner_id      uuid references public.profiles (id) on delete restrict,
  currency      text not null default 'UGX' check (currency = 'UGX'),
  name          text not null,
  created_at    timestamptz not null default now(),
  -- personal accounts need an owner; system accounts must not have one
  constraint owner_matches_type check (
    (account_type in ('investor_wallet', 'farmer_payable')) = (owner_id is not null)
  )
);

-- one account of each personal type per owner; one of each system type
create unique index money_accounts_owner_type_uq
  on public.money_accounts (account_type, owner_id) where owner_id is not null;
create unique index money_accounts_system_type_uq
  on public.money_accounts (account_type) where owner_id is null;

create table public.journal_entries (
  id                 uuid primary key default gen_random_uuid(),
  entry_type         public.journal_entry_type not null,
  reference          text,                    -- e.g. MoMo transaction id, order id
  idempotency_key    text unique,             -- retried requests can never double-post
  reverses_entry_id  uuid unique references public.journal_entries (id),
  memo               text,
  created_by         uuid references public.profiles (id),
  created_at         timestamptz not null default now(),
  constraint reversal_links check (
    (entry_type = 'reversal') = (reverses_entry_id is not null)
  )
);

create table public.journal_lines (
  id          bigint generated always as identity primary key,
  entry_id    uuid not null references public.journal_entries (id) on delete restrict,
  account_id  uuid not null references public.money_accounts (id) on delete restrict,
  debit       bigint not null default 0 check (debit >= 0),
  credit      bigint not null default 0 check (credit >= 0),
  constraint one_side_only check ((debit > 0) <> (credit > 0))
);

create index journal_lines_entry_idx   on public.journal_lines (entry_id);
create index journal_lines_account_idx on public.journal_lines (account_id);

-- Every entry must balance (total debits = total credits) and have at
-- least two lines. Checked at COMMIT so all lines can be inserted first.
create or replace function public.check_entry_balanced()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  _d bigint; _c bigint; _n int;
begin
  select coalesce(sum(debit), 0), coalesce(sum(credit), 0), count(*)
    into _d, _c, _n
  from public.journal_lines where entry_id = new.entry_id;

  if _n < 2 or _d <> _c then
    raise exception 'Journal entry % is unbalanced (lines=%, debits=%, credits=%)',
      new.entry_id, _n, _d, _c;
  end if;
  return null;
end;
$$;

create constraint trigger journal_lines_balanced
  after insert on public.journal_lines
  deferrable initially deferred
  for each row execute function public.check_entry_balanced();

-- Balance per account, signed by the account's normal side.
create view public.account_balances
with (security_invoker = true) as
select
  a.id as account_id,
  a.account_type,
  a.owner_id,
  case when a.account_type in ('investor_wallet', 'farmer_payable', 'fee_revenue')
       then coalesce(sum(l.credit - l.debit), 0)
       else coalesce(sum(l.debit - l.credit), 0)
  end::bigint as balance_ugx
from public.money_accounts a
left join public.journal_lines l on l.account_id = a.id
group by a.id, a.account_type, a.owner_id;

-- ---------------------------------------------------------------------
-- 7. Holdings ledger — who owns how many grams, of what, where
-- ---------------------------------------------------------------------
create table public.holding_movements (
  id                bigint generated always as identity primary key,
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  commodity_id      uuid not null references public.commodities (id) on delete restrict,
  hub_id            uuid not null references public.hubs (id) on delete restrict,
  grams             bigint not null check (grams <> 0),  -- + in, - out
  movement_type     public.holding_movement_type not null,
  journal_entry_id  uuid references public.journal_entries (id),
  reference         text,
  created_by        uuid references public.profiles (id),
  created_at        timestamptz not null default now()
);

create index holding_movements_owner_idx
  on public.holding_movements (investor_id, commodity_id, hub_id);

create view public.holding_balances
with (security_invoker = true) as
select investor_id, commodity_id, hub_id, sum(grams)::bigint as grams
from public.holding_movements
group by investor_id, commodity_id, hub_id;

-- ---------------------------------------------------------------------
-- 8. Hub stock ledger — physical grain in each hub.
--    Buying does NOT move grain: it changes ownership (holdings).
--    Available-to-sell = physical stock - grams owned by investors.
-- ---------------------------------------------------------------------
create table public.stock_movements (
  id              bigint generated always as identity primary key,
  hub_id          uuid not null references public.hubs (id) on delete restrict,
  commodity_id    uuid not null references public.commodities (id) on delete restrict,
  grams           bigint not null check (grams <> 0),
  movement_type   public.stock_movement_type not null,
  farmer_id       uuid references public.profiles (id),
  quality_grade   text,
  reference       text,
  created_by      uuid references public.profiles (id),
  created_at      timestamptz not null default now()
);

create index stock_movements_hub_idx on public.stock_movements (hub_id, commodity_id);

create view public.hub_physical_stock
with (security_invoker = true) as
select hub_id, commodity_id, sum(grams)::bigint as grams
from public.stock_movements
group by hub_id, commodity_id;

-- ---------------------------------------------------------------------
-- 9. Audit log
-- ---------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  action      text not null,
  table_name  text not null,
  record_id   text,
  old_data    jsonb,
  new_data    jsonb,
  created_at  timestamptz not null default now()
);

create index audit_log_table_idx on public.audit_log (table_name, created_at desc);

create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(),
    tg_op,
    tg_table_name,
    coalesce(
      case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end ->> 'id',
      case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end ->> 'user_id'
    ),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end
  );
  return coalesce(new, old);
end;
$$;

create trigger audit_profiles     after insert or update or delete on public.profiles
  for each row execute function public.audit_row_change();
create trigger audit_user_roles   after insert or update or delete on public.user_roles
  for each row execute function public.audit_row_change();
create trigger audit_commodities  after insert or update or delete on public.commodities
  for each row execute function public.audit_row_change();
create trigger audit_hubs         after insert or update or delete on public.hubs
  for each row execute function public.audit_row_change();
create trigger audit_hub_managers after insert or update or delete on public.hub_managers
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 10. Append-only enforcement on all ledger tables
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'journal_entries', 'journal_lines', 'holding_movements',
    'stock_movements', 'audit_log'
  ] loop
    execute format(
      'create trigger %1$s_no_update_delete before update or delete on public.%1$I
         for each row execute function public.forbid_mutation()', t);
    execute format(
      'create trigger %1$s_no_truncate before truncate on public.%1$I
         for each statement execute function public.forbid_mutation()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 11. updated_at maintenance
-- ---------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at := now(); return new; end; $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 12. New sign-up: profile + investor role + wallet.
--     Role is never taken from sign-up metadata; other roles are
--     granted by an admin.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, phone, full_name)
  values (
    new.id,
    new.email,
    nullif(new.phone, ''),
    nullif(new.raw_user_meta_data ->> 'full_name', '')
  );

  insert into public.user_roles (user_id, role) values (new.id, 'investor');

  insert into public.money_accounts (account_type, owner_id, name)
  values ('investor_wallet', new.id, 'Wallet');

  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- 13. System money accounts
-- ---------------------------------------------------------------------
insert into public.money_accounts (account_type, name) values
  ('fee_revenue',      'Transaction fee revenue'),
  ('platform_trading', 'Platform trading position'),
  ('momo_clearing',    'Mobile Money clearing'),
  ('bank_clearing',    'Trust bank account clearing'),
  ('suspense',         'Suspense');

-- ---------------------------------------------------------------------
-- 14. Row Level Security
-- ---------------------------------------------------------------------
alter table public.profiles          enable row level security;
alter table public.user_roles        enable row level security;
alter table public.commodities       enable row level security;
alter table public.hubs              enable row level security;
alter table public.hub_managers      enable row level security;
alter table public.money_accounts    enable row level security;
alter table public.journal_entries   enable row level security;
alter table public.journal_lines     enable row level security;
alter table public.holding_movements enable row level security;
alter table public.stock_movements   enable row level security;
alter table public.audit_log         enable row level security;

-- Profiles: read own, admins/auditors read all. Edits go through RPCs
-- (added later), except admins.
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.can_read_all());
create policy profiles_admin_update on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Roles: read own, admins/auditors read all; only admins grant/revoke.
create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.can_read_all());
create policy user_roles_admin_insert on public.user_roles for insert to authenticated
  with check (public.is_admin());
create policy user_roles_admin_delete on public.user_roles for delete to authenticated
  using (public.is_admin());

-- Commodities & hubs: any signed-in user can read; admins manage.
create policy commodities_select on public.commodities for select to authenticated using (true);
create policy commodities_admin_write on public.commodities for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy hubs_select on public.hubs for select to authenticated using (true);
create policy hubs_admin_write on public.hubs for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy hub_managers_select on public.hub_managers for select to authenticated
  using (user_id = auth.uid() or public.can_read_all());
create policy hub_managers_admin_write on public.hub_managers for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Money: owners see their own accounts and lines; admins/auditors see all.
-- No write policies: only SECURITY DEFINER functions post entries.
create policy money_accounts_select on public.money_accounts for select to authenticated
  using (owner_id = auth.uid() or public.can_read_all());

create policy journal_lines_select on public.journal_lines for select to authenticated
  using (
    public.can_read_all() or exists (
      select 1 from public.money_accounts a
      where a.id = journal_lines.account_id and a.owner_id = auth.uid()
    )
  );

create policy journal_entries_select on public.journal_entries for select to authenticated
  using (
    public.can_read_all() or exists (
      select 1 from public.journal_lines l
      join public.money_accounts a on a.id = l.account_id
      where l.entry_id = journal_entries.id and a.owner_id = auth.uid()
    )
  );

-- Holdings: own only; admins/auditors all. Hub managers get hub totals
-- through a dedicated function later, never investor-level rows.
create policy holding_movements_select on public.holding_movements for select to authenticated
  using (investor_id = auth.uid() or public.can_read_all());

-- Stock: hub managers see their own hubs; admins/auditors all.
create policy stock_movements_select on public.stock_movements for select to authenticated
  using (public.can_read_all() or public.is_hub_manager_of(hub_id));

create policy audit_log_select on public.audit_log for select to authenticated
  using (public.can_read_all());

-- Belt and braces: clients can never write ledger tables directly.
revoke insert, update, delete, truncate on
  public.journal_entries, public.journal_lines, public.holding_movements,
  public.stock_movements, public.audit_log, public.money_accounts
from anon, authenticated;

-- Anonymous users get nothing from these tables.
revoke all on
  public.profiles, public.user_roles, public.hub_managers,
  public.money_accounts, public.journal_entries, public.journal_lines,
  public.holding_movements, public.stock_movements, public.audit_log
from anon;

-- Helper functions are callable by signed-in users only.
revoke execute on function
  public.has_role(public.app_role), public.is_admin(), public.is_auditor(),
  public.can_read_all(), public.is_hub_manager_of(uuid)
from public, anon;
grant execute on function
  public.has_role(public.app_role), public.is_admin(), public.is_auditor(),
  public.can_read_all(), public.is_hub_manager_of(uuid)
to authenticated;
