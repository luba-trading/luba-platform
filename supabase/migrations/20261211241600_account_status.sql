-- Account status and granular restrictions (docs/BUSINESS_DECISIONS.md §12.2).
--
-- "Pending verification" is already the KYC status, so account_status holds the other
-- four: active, restricted, suspended, closed.
--   * restricted  : still signed in and able to read everything, but blocked from the
--                   activities listed in `restrictions` (buying, selling, withdrawals,
--                   collections). At least one restriction is required.
--   * suspended   : signed in but with no roles and no activity (is_active = false).
--   * closed      : as suspended, and only allowed when the account holds no money,
--                   no stock and has no withdrawal in progress.
-- Every change needs a written reason and is recorded in account_status_events with
-- who made it and when. The reason is for staff only; investors are never shown it.

create type public.account_status as enum ('active', 'restricted', 'suspended', 'closed');

create type public.account_restriction as enum ('buying', 'selling', 'withdrawals', 'collections');

alter table public.profiles
  add column account_status public.account_status not null default 'active',
  add column restrictions   public.account_restriction[] not null default '{}';

alter table public.profiles
  add constraint profiles_restrictions_match_status
  check ((account_status = 'restricted') = (cardinality(restrictions) > 0));

-- Status and restrictions change only through set_account_status. is_active follows
-- the status, so a suspended or closed account immediately loses every role.
create or replace function public.profiles_account_status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.account_status is distinct from old.account_status
      or new.restrictions is distinct from old.restrictions)
     and coalesce(current_setting('luba.account_write', true), '') <> 'on' then
    raise exception 'Account status changes only through set_account_status'
      using errcode = 'insufficient_privilege';
  end if;
  if new.account_status is distinct from old.account_status then
    new.is_active := new.account_status in ('active', 'restricted');
  end if;
  return new;
end;
$$;

create trigger profiles_account_status_guard before update on public.profiles
  for each row execute function public.profiles_account_status_guard();

-- ---------------------------------------------------------------------
-- History: who changed what, when and why. Append-only.
-- ---------------------------------------------------------------------
create table public.account_status_events (
  id                bigint generated always as identity primary key,
  investor_id       uuid not null references public.profiles (id) on delete restrict,
  from_status       public.account_status not null,
  to_status         public.account_status not null,
  from_restrictions public.account_restriction[] not null,
  to_restrictions   public.account_restriction[] not null,
  reason            text not null check (length(trim(reason)) > 0),
  changed_by        uuid not null references public.profiles (id),
  created_at        timestamptz not null default now()
);
create index account_status_events_investor_idx
  on public.account_status_events (investor_id, created_at desc);

alter table public.account_status_events enable row level security;
create policy account_status_events_select on public.account_status_events for select to authenticated
  using (public.can_read_all());
revoke insert, update, delete, truncate on public.account_status_events from anon, authenticated;
revoke all on public.account_status_events from anon;

create trigger account_status_events_no_update_delete before update or delete on public.account_status_events
  for each row execute function public.forbid_mutation();
create trigger account_status_events_no_truncate before truncate on public.account_status_events
  for each statement execute function public.forbid_mutation();

-- ---------------------------------------------------------------------
-- Enforcement. Checked where the row is created, so no function can skip it.
-- ---------------------------------------------------------------------
create or replace function public._assert_not_restricted(_investor uuid, _kind public.account_restriction)
returns void
language plpgsql stable security definer set search_path = ''
as $$
declare
  _p public.profiles;
begin
  select * into _p from public.profiles where id = _investor;
  if not found then return; end if;

  if _p.account_status = 'suspended' then
    raise exception 'Your account is suspended. Please contact Luba support.'
      using errcode = 'insufficient_privilege';
  elsif _p.account_status = 'closed' then
    raise exception 'Your account is closed.' using errcode = 'insufficient_privilege';
  elsif _kind = any (_p.restrictions) then
    raise exception 'Your account is restricted from %. Please contact Luba support.',
      case _kind
        when 'buying' then 'buying'
        when 'selling' then 'selling'
        when 'withdrawals' then 'withdrawing funds'
        else 'collecting stock'
      end
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke execute on function public._assert_not_restricted(uuid, public.account_restriction)
  from public, anon, authenticated;

create or replace function public.trade_quotes_restriction_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Checked when the quote is given and again when it is executed, so a restriction
  -- applied in between still stops the trade.
  if tg_op = 'UPDATE' and not (new.status = 'executed' and old.status is distinct from 'executed') then
    return new;
  end if;
  perform public._assert_not_restricted(
    new.investor_id,
    case when new.side = 'buy' then 'buying' else 'selling' end::public.account_restriction);
  return new;
end;
$$;

create trigger trade_quotes_restriction_guard before insert or update on public.trade_quotes
  for each row execute function public.trade_quotes_restriction_guard();

create or replace function public.withdrawal_requests_restriction_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._assert_not_restricted(new.investor_id, 'withdrawals');
  return new;
end;
$$;

create trigger withdrawal_requests_restriction_guard before insert on public.withdrawal_requests
  for each row execute function public.withdrawal_requests_restriction_guard();

create or replace function public.collection_requests_restriction_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public._assert_not_restricted(new.investor_id, 'collections');
  return new;
end;
$$;

create trigger collection_requests_restriction_guard before insert on public.collection_requests
  for each row execute function public.collection_requests_restriction_guard();

revoke execute on function
  public.profiles_account_status_guard(),
  public.trade_quotes_restriction_guard(),
  public.withdrawal_requests_restriction_guard(),
  public.collection_requests_restriction_guard()
from public, anon, authenticated;

-- A suspended or closed account used to be told "must be KYC-approved"; say what is wrong.
create or replace function public._assert_can_trade(_investor uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare
  _p public.profiles;
begin
  if _investor is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _p from public.profiles where id = _investor;
  if not found then
    raise exception 'Your account must be KYC-approved before trading';
  end if;
  if _p.account_status in ('suspended', 'closed') then
    perform public._assert_not_restricted(_investor, 'buying');
  end if;
  if not (_p.is_active and _p.kyc_status = 'approved') then
    raise exception 'Your account must be KYC-approved before trading';
  end if;
  if not exists (select 1 from public.user_roles where user_id = _investor
                 and role in ('investor', 'corporate_investor')) then
    raise exception 'Only investors can trade' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- set_account_status (admin)
-- ---------------------------------------------------------------------
create or replace function public.set_account_status(
  _user         uuid,
  _status       public.account_status,
  _restrictions public.account_restriction[],
  _reason       text
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _p        public.profiles;
  _new_res  public.account_restriction[];
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can change an account status'
      using errcode = 'insufficient_privilege';
  end if;
  if _user = auth.uid() then
    raise exception 'You cannot change your own account status' using errcode = 'insufficient_privilege';
  end if;
  if _status is null then
    raise exception 'Choose a status';
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Give a reason, so the history shows why this was done';
  end if;

  select * into _p from public.profiles where id = _user for update;
  if not found then
    raise exception 'User not found';
  end if;

  -- Distinct and ordered, so the same choice is always stored the same way.
  select coalesce(array_agg(r order by r), '{}') into _new_res
    from (select distinct r from unnest(coalesce(_restrictions, '{}')) as r) s;

  if _status = 'restricted' and cardinality(_new_res) = 0 then
    raise exception 'Choose at least one restriction, or set the account to active';
  end if;
  if _status <> 'restricted' then
    _new_res := '{}';
  end if;

  if _status = _p.account_status and _new_res = _p.restrictions then
    raise exception 'Nothing to change: the account is already %', _p.account_status;
  end if;

  if _status = 'closed' then
    if public._account_balance(public._wallet_account(_user)) <> 0 then
      raise exception 'An account with money in its wallet cannot be closed. Withdraw or reverse it first.';
    end if;
    if exists (select 1 from public.lot_balances where owner_kind = 'investor' and owner_id = _user and grams <> 0) then
      raise exception 'An account that still holds stock cannot be closed. Sell or collect it first.';
    end if;
    if exists (select 1 from public.withdrawal_requests where investor_id = _user and status in ('pending', 'approved')) then
      raise exception 'An account with a withdrawal in progress cannot be closed.';
    end if;
    if exists (select 1 from public.collection_requests where investor_id = _user and status in ('requested', 'approved', 'locked')) then
      raise exception 'An account with a collection in progress cannot be closed.';
    end if;
  end if;

  insert into public.account_status_events
    (investor_id, from_status, to_status, from_restrictions, to_restrictions, reason, changed_by)
  values (_user, _p.account_status, _status, _p.restrictions, _new_res, trim(_reason), auth.uid());

  perform set_config('luba.account_write', 'on', true);
  update public.profiles
     set account_status = _status, restrictions = _new_res
   where id = _user;
  perform set_config('luba.account_write', '', true);
end;
$$;

-- ---------------------------------------------------------------------
-- Reads for the admin Users screen (admins and auditors)
-- ---------------------------------------------------------------------
create or replace function public.admin_list_users(_search text default null, _limit integer default 50)
returns table (
  id             uuid,
  full_name      text,
  email          text,
  phone          text,
  kyc_status     public.kyc_status,
  account_status public.account_status,
  restrictions   public.account_restriction[],
  roles          text[],
  wallet_ugx     bigint,
  created_at     timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _q text := nullif(trim(coalesce(_search, '')), '');
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can list users' using errcode = 'insufficient_privilege';
  end if;
  return query
  select p.id, p.full_name, p.email, p.phone, p.kyc_status, p.account_status, p.restrictions,
         coalesce((select array_agg(ur.role::text order by ur.role) from public.user_roles ur where ur.user_id = p.id), '{}'),
         public._account_balance(public._wallet_account(p.id)),
         p.created_at
    from public.profiles p
   where _q is null
      or p.full_name ilike '%' || _q || '%'
      or p.email ilike '%' || _q || '%'
      or p.phone ilike '%' || _q || '%'
   order by p.created_at desc
   limit least(greatest(coalesce(_limit, 50), 1), 200);
end;
$$;

create or replace function public.admin_account_status_history(_user uuid)
returns table (
  id                bigint,
  from_status       public.account_status,
  to_status         public.account_status,
  from_restrictions public.account_restriction[],
  to_restrictions   public.account_restriction[],
  reason            text,
  changed_by_name   text,
  created_at        timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can read account history' using errcode = 'insufficient_privilege';
  end if;
  return query
  select e.id, e.from_status, e.to_status, e.from_restrictions, e.to_restrictions, e.reason,
         coalesce(p.full_name, p.email), e.created_at
    from public.account_status_events e
    left join public.profiles p on p.id = e.changed_by
   where e.investor_id = _user
   order by e.id desc;
end;
$$;

revoke execute on function
  public.set_account_status(uuid, public.account_status, public.account_restriction[], text),
  public.admin_list_users(text, integer),
  public.admin_account_status_history(uuid)
from public, anon;
grant execute on function
  public.set_account_status(uuid, public.account_status, public.account_restriction[], text),
  public.admin_list_users(text, integer),
  public.admin_account_status_history(uuid)
to authenticated;
