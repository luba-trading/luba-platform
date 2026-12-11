-- One admin cannot lock everybody out
-- =====================================================================
-- 0011 stopped an admin granting themselves a role. It did not stop an admin
-- taking admin away from everybody else, by three separate doors, all of which
-- I confirmed against the database before writing this:
--
--   1. `set_account_status(other_admin, 'suspended')` — will happily suspend the
--      only other admin. `is_active` follows the status, so they stop being an
--      admin.
--   2. `set_account_status(other_admin, 'restricted', '{...}')` — the same, and
--      restrictions do not cover administration.
--   3. `update public.profiles set is_active = false` — no function involved.
--      The `profiles_admin_update` policy allows an admin to update any profile,
--      and the only trigger on the table guarded `kyc_status` and
--      `account_status`. `is_active = false` on every admin leaves zero admins.
--
-- A platform with no admins cannot be repaired from inside: nothing can approve
-- a role, nothing can lift a suspension. So this closes all three.
--
-- What "last admin" means here: an admin whose account is active. A suspended
-- admin is not an admin until somebody lifts the suspension, and somebody else
-- has to be able to do that.

-- ---------------------------------------------------------------------
-- 1. One definition of "can still administer"
-- ---------------------------------------------------------------------
create or replace function public._admin_is_usable(_user uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = _user
      and ur.role = 'platform_admin'
      and p.is_active
      and p.account_status in ('active', 'restricted')
  )
$$;

revoke execute on function public._admin_is_usable(uuid) from public, anon, authenticated;

-- Admins who would still be able to administer if `_excluding` lost everything.
create or replace function public._other_admins_remain(_excluding uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.role = 'platform_admin'
      and ur.user_id <> _excluding
      and p.is_active
      and p.account_status in ('active', 'restricted')
  )
$$;

revoke execute on function public._other_admins_remain(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Suspending or closing the last admin is refused
-- ---------------------------------------------------------------------
-- Re-created with one extra guard. The rest of the body is unchanged from
-- 20261211241600; only the block marked NEW is added.
create or replace function public.set_account_status(
  _user         uuid,
  _status       public.account_status,
  _restrictions public.account_restriction[],
  _reason       text
) returns void
language plpgsql security definer set search_path = '' as $$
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

  -- NEW: an admin who is being taken out of service must not be the last one.
  -- Suspended and closed both make an admin useless; "restricted" does not,
  -- because a restricted admin can still administer — restrictions describe
  -- investing, not staffing.
  if _status in ('suspended', 'closed')
     and public._admin_is_usable(_user)
     and not public._other_admins_remain(_user) then
    raise exception 'That would leave nobody able to administer the platform. Give another account the admin role first.'
      using errcode = 'insufficient_privilege';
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
-- 3. No door around it: clients lose UPDATE on profiles, and a trigger guards
--    the columns that decide whether somebody can administer
-- ---------------------------------------------------------------------
-- Nothing in the app writes to `profiles` from a client — every change goes
-- through a function, and those run as the owner — so the grant was only ever a
-- way to bypass the functions. Removing it closes the third door properly
-- rather than relying on a trigger noticing.
drop policy profiles_admin_update on public.profiles;
revoke update on public.profiles from anon, authenticated;

-- Belt and braces for the owner path (a migration, a psql session): the columns
-- that decide whether an account can administer cannot be changed by hand.
-- KYC already has its own guard on `kyc_status`; this one covers the rest.
create or replace function public.profiles_privilege_guard()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.is_active is distinct from old.is_active
      or new.account_status is distinct from old.account_status)
     and coalesce(current_setting('luba.account_write', true), '') <> 'on' then
    raise exception 'Account activity is changed only through set_account_status()'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

create trigger profiles_privilege_guard before update on public.profiles
  for each row execute function public.profiles_privilege_guard();

-- ---------------------------------------------------------------------
-- 4. The same guard in the role change flow
-- ---------------------------------------------------------------------
-- 0011 refused to revoke the last admin's *role*. These three doors were the
-- ways around it. The check in approve_role_change() counted admins by role
-- alone, so an admin whose account was suspended still counted as cover; count
-- what can actually administer instead.
create or replace function public.approve_role_change(_request_id uuid, _note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _r  public.role_change_requests;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can approve a role change' using errcode = 'insufficient_privilege';
  end if;

  select * into _r from public.role_change_requests where id = _request_id for update;
  if not found then
    raise exception 'Request not found';
  end if;
  if _r.status <> 'pending' then
    raise exception 'That request is already %', _r.status;
  end if;
  if _r.requested_by = _me then
    raise exception 'Somebody else must approve a role change you requested'
      using errcode = 'insufficient_privilege';
  end if;

  if _r.action = 'revoke' and _r.role = 'platform_admin'
     and public._admin_is_usable(_r.user_id)
     and not public._other_admins_remain(_r.user_id) then
    raise exception 'That would leave nobody able to administer the platform';
  end if;

  if _r.action = 'grant' then
    insert into public.user_roles (user_id, role, granted_by)
    values (_r.user_id, _r.role, _r.requested_by)
    on conflict (user_id, role) do nothing;
  else
    delete from public.user_roles where user_id = _r.user_id and role = _r.role;
  end if;

  update public.role_change_requests
     set status = 'approved', decided_by = _me, decided_at = now(),
         decision_note = nullif(trim(_note), '')
   where id = _r.id;
end;
$$;

revoke execute on function public.approve_role_change(uuid, text) from public, anon;
grant  execute on function public.approve_role_change(uuid, text) to authenticated;
