-- The auditor role is read-only. Three functions let an auditor change data.

create or replace function public.run_listing_expiry()
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can run the expiry' using errcode = 'insufficient_privilege';
  end if;
  return public.expire_listings();
end;
$$;

create or replace function public.run_momo_deposit_expiry()
returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can run the expiry' using errcode = 'insufficient_privilege';
  end if;
  return public.expire_momo_deposit_intents();
end;
$$;

-- Viewing the list marked lapsed invites expired, in the viewer's name. Now only an admin's view does.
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
  -- Qualified with an alias: this function returns columns called status, expires_at and
  -- decision_note, and a bare use of those names here is ambiguous.
  update public.staff_invites s
     set status = 'expired', decided_by = _me, decided_at = now(),
         decision_note = coalesce(s.decision_note, 'Expired'), updated_at = now()
   where public.is_admin() and s.status = 'pending' and s.expires_at <= now();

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
