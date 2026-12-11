-- Granting a role needs a second person
-- =====================================================================
-- `user_roles` was writable by any signed-in admin with a plain insert, and the
-- RLS policy asked only "is the caller an admin?". So an admin could grant
-- `platform_admin` to any account, including their own, in one request — and
-- `TRUNCATE` was granted too, which bypasses RLS entirely. Every other sensitive
-- change in this system needs two people; the one that hands out power needed
-- none.
--
-- What replaces it:
--
--   request_role_change()   an admin asks for a grant or a revocation, with a reason
--   approve_role_change()   a *different* admin agrees; only then does user_roles change
--   reject_role_change()    a different admin declines, with a reason
--   cancel_role_change()    the requester withdraws their own pending request
--
-- Writes to `user_roles` are taken away from clients entirely, so the functions
-- above are the only path — a policy can be forgotten, a missing grant cannot be
-- used. Server-side code (the signup trigger, KYC approval) runs as the table
-- owner and is unaffected.
--
-- Not covered by design: the `investor` role every account gets at signup, and
-- the roles a server function issues as part of another decision (a corporate
-- KYC approval grants `corporate_investor`). Those are not one person handing
-- themselves power; they are consequences of a signup or a review that already
-- happened.

-- ---------------------------------------------------------------------
-- 1. The request
-- ---------------------------------------------------------------------
create type public.role_change_action  as enum ('grant', 'revoke');
create type public.role_change_status  as enum ('pending', 'approved', 'rejected', 'cancelled');

create table public.role_change_requests (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete restrict,
  role            public.app_role not null,
  action          public.role_change_action not null,
  status          public.role_change_status not null default 'pending',
  reason          text not null check (length(trim(reason)) > 0),
  requested_by    uuid not null references public.profiles (id),
  requested_at    timestamptz not null default now(),
  decided_by      uuid references public.profiles (id),
  decided_at      timestamptz,
  decision_note   text,

  -- A decided request always says who decided it and when; a pending one never
  -- does. Without this, a half-written approval could look approved and do
  -- nothing.
  constraint role_change_decision_complete check (
    (status = 'pending') = (decided_by is null and decided_at is null)
  )
);

-- One open request per (user, role) at a time. Asking twice for the same role
-- on the same person is a double tap, not a second decision to make.
create unique index role_change_one_pending
  on public.role_change_requests (user_id, role)
  where status = 'pending';
create index role_change_pending_idx
  on public.role_change_requests (requested_at) where status = 'pending';

alter table public.role_change_requests enable row level security;

-- Admins and auditors see every request; an ordinary investor sees nothing,
-- including their own — who is being considered for what is a staff matter, and
-- a rejected grant should not be visible to the person it was about.
create policy role_change_select on public.role_change_requests for select to authenticated
  using (public.can_read_all());

revoke insert, update, delete, truncate on public.role_change_requests from anon, authenticated;
revoke all on public.role_change_requests from anon;

-- Same shape as withdrawal_requests: a request is created, then decided once.
-- `forbid_mutation()` would be wrong here — it refuses every UPDATE, and this
-- table's whole purpose is the pending → decided transition. "Decided once" is
-- enforced by applying decisions to pending rows only (`for update` + a status
-- check) and by `role_change_decided_once` below, which is what actually stops
-- an approved request being flipped afterwards.
create trigger audit_role_change_requests after insert or update on public.role_change_requests
  for each row execute function public.audit_row_change();
create trigger role_change_no_delete
  before delete on public.role_change_requests
  for each row execute function public.forbid_mutation();
create trigger role_change_no_truncate
  before truncate on public.role_change_requests
  for each statement execute function public.forbid_mutation();

-- A decided request is final: the only legal update leaves it pending and moves
-- it once. Anything else — re-opening it, editing the reason after the fact,
-- changing who decided it — is refused at the row level, so it holds even for
-- the table owner running a migration by hand.
create or replace function public.role_change_decided_once()
returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'pending' then
    raise exception 'This request is already % and cannot be changed', old.status;
  end if;
  -- Checked before the transition, so an attempted edit is reported as an edit
  -- rather than as a malformed decision.
  if new.user_id <> old.user_id or new.role <> old.role or new.action <> old.action
     or new.reason <> old.reason or new.requested_by <> old.requested_by then
    raise exception 'What was asked for cannot change after it is requested';
  end if;
  if new.status = 'pending' then
    raise exception 'A decision must move the request out of pending';
  end if;
  return new;
end;
$$;

create trigger role_change_decided_once before update on public.role_change_requests
  for each row execute function public.role_change_decided_once();

-- ---------------------------------------------------------------------
-- 2. Taking direct writes away from clients
-- ---------------------------------------------------------------------
-- The policies on user_roles were the only thing standing between an admin and
-- anyone else's roles. Remove the grants as well, so a mistake in a future
-- policy cannot reopen the hole.
drop policy user_roles_admin_insert on public.user_roles;
drop policy user_roles_admin_delete on public.user_roles;

revoke insert, update, delete, truncate on public.user_roles from anon, authenticated;

-- Server functions that legitimately write roles run as the owner; state the
-- intent so a future audit does not have to guess.
comment on table public.user_roles is
  'Roles are granted only through request_role_change() / approve_role_change(). Clients have no write access.';

-- ---------------------------------------------------------------------
-- 3. Request
-- ---------------------------------------------------------------------
create or replace function public.request_role_change(
  _user_id uuid,
  _role    public.app_role,
  _action  public.role_change_action,
  _reason  text
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me  uuid := auth.uid();
  _id  uuid;
  _has boolean;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.is_admin() then
    raise exception 'Only platform admins can change roles' using errcode = 'insufficient_privilege';
  end if;
  if _user_id is null or _role is null or _action is null then
    raise exception 'Choose a person, a role and whether it is granted or revoked';
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Give a reason, so the record shows why';
  end if;

  if not exists (select 1 from public.profiles where id = _user_id) then
    raise exception 'User not found';
  end if;

  _has := exists (select 1 from public.user_roles where user_id = _user_id and role = _role);

  -- A request that asks for what is already true is a mistake, not a decision.
  if _action = 'grant' and _has then
    raise exception 'That person already has the % role', _role;
  end if;
  if _action = 'revoke' and not _has then
    raise exception 'That person does not have the % role', _role;
  end if;

  -- Losing your own admin rights is a request somebody else has to see, and a
  -- request you make about yourself fails the two-person rule at the first step.
  if _action = 'revoke' and _user_id = _me then
    raise exception 'Ask another admin to remove your own role' using errcode = 'insufficient_privilege';
  end if;

  insert into public.role_change_requests (user_id, role, action, reason, requested_by)
  values (_user_id, _role, _action, trim(_reason), _me)
  returning id into _id;

  return _id;
exception
  when unique_violation then
    raise exception 'There is already a pending request for that role on that person';
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Decide
-- ---------------------------------------------------------------------
create or replace function public.approve_role_change(_request_id uuid, _note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _r  public.role_change_requests;
  _target_active boolean;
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

  -- Guard the last admin: an approved revocation that leaves nobody able to
  -- approve the next one locks the platform out of its own admin screens.
  if _r.action = 'revoke' and _r.role = 'platform_admin' then
    select p.is_active into _target_active from public.profiles p where p.id = _r.user_id;
    if coalesce(_target_active, false)
       and (select count(*) from public.user_roles ur
             join public.profiles p on p.id = ur.user_id
            where ur.role = 'platform_admin'
              and p.is_active
              and ur.user_id <> _r.user_id) = 0 then
      raise exception 'That would leave nobody able to administer the platform';
    end if;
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

create or replace function public.reject_role_change(_request_id uuid, _reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _r  public.role_change_requests;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can reject a role change' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(trim(_reason), '') = '' then
    raise exception 'Give a reason for rejecting';
  end if;

  select * into _r from public.role_change_requests where id = _request_id for update;
  if not found then
    raise exception 'Request not found';
  end if;
  if _r.status <> 'pending' then
    raise exception 'That request is already %', _r.status;
  end if;

  update public.role_change_requests
     set status = 'rejected', decided_by = _me, decided_at = now(),
         decision_note = trim(_reason)
   where id = _r.id;
end;
$$;

-- Withdrawing your own request needs no second person: nothing has happened yet.
create or replace function public.cancel_role_change(_request_id uuid, _reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
  _r  public.role_change_requests;
begin
  select * into _r from public.role_change_requests where id = _request_id for update;
  if not found then
    raise exception 'Request not found';
  end if;
  if _r.status <> 'pending' then
    raise exception 'That request is already %', _r.status;
  end if;
  if _r.requested_by <> _me and not public.is_admin() then
    raise exception 'You can only withdraw your own request' using errcode = 'insufficient_privilege';
  end if;

  update public.role_change_requests
     set status = 'cancelled', decided_by = _me, decided_at = now(),
         decision_note = nullif(trim(_reason), '')
   where id = _r.id;
end;
$$;

revoke execute on function
  public.request_role_change(uuid, public.app_role, public.role_change_action, text),
  public.approve_role_change(uuid, text),
  public.reject_role_change(uuid, text),
  public.cancel_role_change(uuid, text)
from public, anon;
grant execute on function
  public.request_role_change(uuid, public.app_role, public.role_change_action, text),
  public.approve_role_change(uuid, text),
  public.reject_role_change(uuid, text),
  public.cancel_role_change(uuid, text)
to authenticated;

-- ---------------------------------------------------------------------
-- 5. Reading the queue
-- ---------------------------------------------------------------------
create or replace function public.list_role_change_requests(_pending_only boolean default true)
returns table (
  id            uuid,
  user_id       uuid,
  user_name     text,
  user_email    text,
  role          public.app_role,
  action        public.role_change_action,
  status        public.role_change_status,
  reason        text,
  requested_by_name text,
  requested_at  timestamptz,
  decided_by_name   text,
  decided_at    timestamptz,
  decision_note text,
  -- Whether this caller may approve it: not their own request.
  can_decide    boolean
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.is_admin() then
    raise exception 'Not allowed to see role change requests' using errcode = 'insufficient_privilege';
  end if;

  return query
  select r.id, r.user_id, p.full_name, p.email, r.role, r.action, r.status, r.reason,
         rq.full_name, r.requested_at, dc.full_name, r.decided_at, r.decision_note,
         (r.status = 'pending' and r.requested_by <> _me)
  from public.role_change_requests r
  join public.profiles p on p.id = r.user_id
  left join public.profiles rq on rq.id = r.requested_by
  left join public.profiles dc on dc.id = r.decided_by
  where not _pending_only or r.status = 'pending'
  order by r.requested_at desc
  limit 200;
end;
$$;

revoke execute on function public.list_role_change_requests(boolean) from public, anon;
grant  execute on function public.list_role_change_requests(boolean) to authenticated;
