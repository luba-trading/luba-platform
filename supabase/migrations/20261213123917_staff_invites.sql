-- Staff account provisioning (admin invite, two-admin rule)
-- =========================================================
-- Staff do not self-sign up. An admin requests a staff account (email, role,
-- optional hub), a different admin approves it, and an Edge Function creates the
-- auth user (service role, email confirmed, password set at approval). The
-- handle_new_user() trigger applies the invited role/hub at account creation so
-- the account never receives the default investor role or wallet.
--
-- Statuses:
--   pending   - requested, awaiting a different admin's approval
--   approved  - approved (transitional during provisioning)
--   activated - auth user created and role/hub applied
--   revoked   - revoked by an admin before activation / or cancelled
--   expired   - request expired before activation
--   failed    - provisioning failed (can be reviewed/retried by requesting again)

create type public.staff_invite_status as enum (
  'pending',
  'approved',
  'activated',
  'revoked',
  'expired',
  'failed'
);

create table public.staff_invites (
  id             uuid primary key default gen_random_uuid(),
  email          text not null,
  full_name      text,
  role           public.app_role not null,
  hub_id         uuid references public.hubs (id) on delete restrict,
  reason         text not null check (length(trim(reason)) > 0),
  status         public.staff_invite_status not null default 'pending',
  requested_by   uuid not null references public.profiles (id),
  requested_at   timestamptz not null default now(),
  approved_by    uuid references public.profiles (id),
  approved_at    timestamptz,
  decided_by     uuid references public.profiles (id),
  decided_at     timestamptz,
  decision_note  text,
  auth_user_id   uuid references public.profiles (id),
  expires_at     timestamptz not null default (now() + interval '7 days'),
  error_message  text,
  updated_at     timestamptz not null default now(),
  constraint staff_invites_email_lower check (email = lower(trim(email))),
  constraint staff_invites_role_not_investor check (role <> 'investor'),
  constraint staff_invites_hub_required_for_manager check ((role = 'hub_manager') = (hub_id is not null)),
  constraint staff_invites_decision_complete check (
    (status = 'pending') = (decided_by is null and decided_at is null)
  )
);

-- One open invite per email at a time.
create unique index staff_invites_one_pending
  on public.staff_invites (lower(email))
  where status = 'pending';

create index staff_invites_status_idx on public.staff_invites (status, requested_at desc);

alter table public.staff_invites enable row level security;

create policy staff_invites_select on public.staff_invites
  for select to authenticated
  using (public.can_read_all());

revoke insert, update, delete, truncate on public.staff_invites from anon, authenticated;
revoke all on public.staff_invites from anon;
grant select on public.staff_invites to authenticated;
grant select, insert, update on public.staff_invites to service_role;

create trigger audit_staff_invites after insert or update on public.staff_invites
  for each row execute function public.audit_row_change();
create trigger staff_invites_no_delete
  before delete on public.staff_invites
  for each row execute function public.forbid_mutation();
create trigger staff_invites_no_truncate
  before truncate on public.staff_invites
  for each statement execute function public.forbid_mutation();

-- A decided invite is final except the controlled activation/failure transition
-- performed by the system (service/definer functions).
create or replace function public.staff_invite_guard_update()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.status in ('activated', 'revoked', 'expired') then
    raise exception 'This invite is already % and cannot be changed', old.status;
  end if;

  -- Pending -> approved/revoked/expired/failed
  if old.status = 'pending' then
    if new.status not in ('approved', 'revoked', 'expired', 'failed') then
      raise exception 'Invalid invite status transition';
    end if;
  end if;

  -- Approved -> activated/failed/expired (system provisioning result)
  if old.status = 'approved' then
    if new.status not in ('activated', 'failed', 'expired') then
      raise exception 'Invalid invite status transition';
    end if;
  end if;

  -- Failed -> pending not allowed; a new invite should be requested instead.
  if old.status = 'failed' then
    raise exception 'A failed invite cannot be changed; request a new invite instead';
  end if;

  -- Identity/request fields are immutable after creation.
  if new.email <> old.email
     or new.role <> old.role
     or new.hub_id is distinct from old.hub_id
     or new.reason <> old.reason
     or new.requested_by <> old.requested_by
     or new.requested_at <> old.requested_at
     or new.expires_at <> old.expires_at then
    raise exception 'Invite details cannot change after it is requested';
  end if;

  new.updated_at := now();
  return new;
end;
$$;

create trigger staff_invites_guard_update before update on public.staff_invites
  for each row execute function public.staff_invite_guard_update();

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function public._staff_invite_assert_admin()
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.is_admin() then
    raise exception 'Only platform admins can manage staff invites' using errcode = 'insufficient_privilege';
  end if;
  return _me;
end;
$$;

revoke all on function public._staff_invite_assert_admin() from public, anon, authenticated;
grant execute on function public._staff_invite_assert_admin() to authenticated;

create or replace function public._staff_invite_email_exists(_email text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p where lower(p.email) = lower(trim(_email))
  )
  or exists (
    select 1 from auth.users u where lower(u.email) = lower(trim(_email))
  );
$$;

revoke all on function public._staff_invite_email_exists(text) from public, anon, authenticated;
-- internal helper; no authenticated grant

-- ---------------------------------------------------------------------
-- Request
-- ---------------------------------------------------------------------
create or replace function public.request_staff_invite(
  _email text,
  _full_name text,
  _role public.app_role,
  _hub_id uuid,
  _reason text
) returns public.staff_invites
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := public._staff_invite_assert_admin();
  _email_clean text := lower(trim(coalesce(_email, '')));
  _name_clean text := nullif(trim(coalesce(_full_name, '')), '');
  _reason_clean text := nullif(trim(coalesce(_reason, '')), '');
  _row public.staff_invites;
begin
  if _email_clean = '' or _email_clean !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid email address';
  end if;
  if _role is null or _role = 'investor' then
    raise exception 'Choose a staff role';
  end if;
  if (_role = 'hub_manager') <> (_hub_id is not null) then
    raise exception 'Hub manager invites require a hub (and only hub manager invites do)';
  end if;
  if _hub_id is not null and not exists (select 1 from public.hubs h where h.id = _hub_id and h.is_active) then
    raise exception 'Hub not found or inactive';
  end if;
  if _reason_clean is null then
    raise exception 'Give a reason, so the record shows why';
  end if;
  if public._staff_invite_email_exists(_email_clean) then
    raise exception 'An account with this email already exists. Use the role-change request for existing accounts.';
  end if;

  -- Expire stale pending invites for this email so a fresh request can proceed.
  update public.staff_invites
     set status = 'expired', decided_by = _me, decided_at = now(),
         decision_note = 'Expired automatically (new request)', updated_at = now()
   where lower(email) = _email_clean
     and status = 'pending'
     and expires_at <= now();

  insert into public.staff_invites (email, full_name, role, hub_id, reason, requested_by)
  values (_email_clean, _name_clean, _role, _hub_id, _reason_clean, _me)
  returning * into _row;

  return _row;
exception
  when unique_violation then
    raise exception 'There is already a pending invite for this email';
end;
$$;

revoke all on function public.request_staff_invite(text, text, public.app_role, uuid, text) from public, anon, authenticated;
grant execute on function public.request_staff_invite(text, text, public.app_role, uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- Revoke (admin; pending only, before activation)
-- ---------------------------------------------------------------------
create or replace function public.revoke_staff_invite(_invite_id uuid, _reason text default null)
returns public.staff_invites
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := public._staff_invite_assert_admin();
  _r public.staff_invites;
  _row public.staff_invites;
begin
  select * into _r from public.staff_invites where id = _invite_id for update;
  if not found then raise exception 'Invite not found'; end if;
  if _r.status <> 'pending' then
    raise exception 'Only pending invites can be revoked';
  end if;

  update public.staff_invites
     set status = 'revoked',
         decided_by = _me,
         decided_at = now(),
         decision_note = nullif(trim(coalesce(_reason, '')), ''),
         updated_at = now()
   where id = _r.id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public.revoke_staff_invite(uuid, text) from public, anon, authenticated;
grant execute on function public.revoke_staff_invite(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- List (admin/auditor)
-- ---------------------------------------------------------------------
create or replace function public.list_staff_invites(_status public.staff_invite_status default null)
returns table (
  id uuid,
  email text,
  full_name text,
  role public.app_role,
  hub_id uuid,
  hub_name text,
  reason text,
  status public.staff_invite_status,
  requested_by uuid,
  requested_by_name text,
  requested_at timestamptz,
  approved_by uuid,
  approved_by_name text,
  approved_at timestamptz,
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  auth_user_id uuid,
  expires_at timestamptz,
  error_message text,
  can_approve boolean
)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.can_read_all() then
    raise exception 'Not allowed to see staff invites' using errcode = 'insufficient_privilege';
  end if;

  -- Opportunistically mark expired pending invites.
  update public.staff_invites
     set status = 'expired', decided_by = _me, decided_at = now(),
         decision_note = coalesce(decision_note, 'Expired'), updated_at = now()
   where status = 'pending' and expires_at <= now();

  return query
  select
    i.id,
    i.email,
    i.full_name,
    i.role,
    i.hub_id,
    h.name as hub_name,
    i.reason,
    i.status,
    i.requested_by,
    rq.full_name as requested_by_name,
    i.requested_at,
    i.approved_by,
    ap.full_name as approved_by_name,
    i.approved_at,
    i.decided_by,
    dc.full_name as decided_by_name,
    i.decided_at,
    i.decision_note,
    i.auth_user_id,
    i.expires_at,
    i.error_message,
    (i.status = 'pending' and i.requested_by <> _me and public.is_admin()) as can_approve
  from public.staff_invites i
  left join public.hubs h on h.id = i.hub_id
  left join public.profiles rq on rq.id = i.requested_by
  left join public.profiles ap on ap.id = i.approved_by
  left join public.profiles dc on dc.id = i.decided_by
  where (_status is null or i.status = _status)
  order by
    case when i.status = 'pending' then 0 else 1 end,
    i.requested_at desc
  limit 200;
end;
$$;

revoke all on function public.list_staff_invites(public.staff_invite_status) from public, anon;
grant execute on function public.list_staff_invites(public.staff_invite_status) to authenticated;

-- ---------------------------------------------------------------------
-- Internal: finalize activation (called by edge function / trigger path)
-- ---------------------------------------------------------------------
create or replace function public._activate_staff_invite(_invite_id uuid, _auth_user_id uuid)
returns public.staff_invites
language plpgsql security definer set search_path = ''
as $$
declare
  _r public.staff_invites;
  _row public.staff_invites;
begin
  select * into _r from public.staff_invites where id = _invite_id for update;
  if not found then raise exception 'Invite not found'; end if;
  if _r.status not in ('approved', 'activated') then
    raise exception 'Invite is not approved for activation';
  end if;
  if _r.status = 'activated' then
    return _r;
  end if;

  update public.staff_invites
     set status = 'activated',
         auth_user_id = _auth_user_id,
         updated_at = now()
   where id = _r.id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public._activate_staff_invite(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Internal: mark approved (edge function step, before createUser)
-- ---------------------------------------------------------------------
create or replace function public._approve_staff_invite_for_provision(_invite_id uuid, _approver_id uuid)
returns public.staff_invites
language plpgsql security definer set search_path = ''
as $$
declare
  _r public.staff_invites;
  _row public.staff_invites;
begin
  if _approver_id is null then
    raise exception 'Approver is required';
  end if;
  if not exists (select 1 from public.user_roles ur where ur.user_id = _approver_id and ur.role = 'platform_admin') then
    raise exception 'Only platform admins can approve staff invites' using errcode = 'insufficient_privilege';
  end if;

  select * into _r from public.staff_invites where id = _invite_id for update;
  if not found then raise exception 'Invite not found'; end if;
  if _r.status <> 'pending' then
    raise exception 'That invite is already %', _r.status;
  end if;
  if _r.expires_at <= now() then
    update public.staff_invites set status = 'expired', decided_by = _approver_id, decided_at = now(),
      decision_note = 'Expired', updated_at = now() where id = _r.id;
    raise exception 'This invite has expired';
  end if;
  if _r.requested_by = _approver_id then
    raise exception 'Somebody else must approve a staff invite you requested' using errcode = 'insufficient_privilege';
  end if;
  if public._staff_invite_email_exists(_r.email) then
    raise exception 'An account with this email already exists. Use the role-change request for existing accounts.';
  end if;

  update public.staff_invites
     set status = 'approved',
         approved_by = _approver_id,
         approved_at = now(),
         decided_by = _approver_id,
         decided_at = now(),
         error_message = null,
         updated_at = now()
   where id = _r.id
  returning * into _row;
  return _row;
end;
$$;

revoke all on function public._approve_staff_invite_for_provision(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Internal: mark failed (edge function)
-- ---------------------------------------------------------------------
create or replace function public._fail_staff_invite(_invite_id uuid, _message text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  update public.staff_invites
     set status = 'failed',
         error_message = left(coalesce(_message, 'Provisioning failed'), 500),
         updated_at = now()
   where id = _invite_id and status in ('approved', 'pending');
end;
$$;

revoke all on function public._fail_staff_invite(uuid, text) from public, anon, authenticated;

grant execute on function public._approve_staff_invite_for_provision(uuid, uuid) to service_role;
grant execute on function public._activate_staff_invite(uuid, uuid) to service_role;
grant execute on function public._fail_staff_invite(uuid, text) to service_role;
grant execute on function public._staff_invite_email_exists(text) to service_role;

-- ---------------------------------------------------------------------
-- Replace signup trigger: staff invites get invited role, no investor role/wallet.
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _invite public.staff_invites;
  _invite_id uuid;
begin
  begin
    _invite_id := nullif(new.raw_user_meta_data ->> 'staff_invite_id', '')::uuid;
  exception when others then
    _invite_id := null;
  end;

  if _invite_id is not null then
    select * into _invite
    from public.staff_invites
    where id = _invite_id
    for update;

    if found and _invite.status in ('approved', 'activated') and lower(_invite.email) = lower(new.email) then
      insert into public.profiles (id, email, phone, full_name)
      values (
        new.id,
        new.email,
        nullif(new.phone, ''),
        coalesce(nullif(trim(_invite.full_name), ''), nullif(new.raw_user_meta_data ->> 'full_name', ''))
      );

      insert into public.user_roles (user_id, role)
      values (new.id, _invite.role)
      on conflict (user_id, role) do nothing;

      if _invite.role = 'hub_manager' and _invite.hub_id is not null then
        insert into public.hub_managers (hub_id, user_id)
        values (_invite.hub_id, new.id)
        on conflict (hub_id, user_id) do nothing;
      end if;

      if _invite.status = 'approved' then
        update public.staff_invites
           set status = 'activated', auth_user_id = new.id, updated_at = now()
         where id = _invite.id;
      end if;

      return new;
    end if;
    -- If metadata points to an invalid invite, fall through to normal signup.
  end if;

  -- Default self-signup (investor).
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
