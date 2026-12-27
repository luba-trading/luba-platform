-- Cancelling a farmer obligation reverses its ledger posting (an advance already paid out
-- stops being owed), so it now takes two admins.
alter table public.farmer_obligations
  add column cancel_requested_by uuid references auth.users(id),
  add column cancel_requested_reason text;

create function public.request_obligation_cancellation(_obligation_id uuid, _reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can request a cancellation' using errcode = 'insufficient_privilege';
  end if;
  if nullif(trim(coalesce(_reason, '')), '') is null then raise exception 'Give a reason for cancelling'; end if;
  update public.farmer_obligations
     set cancel_requested_by = auth.uid(), cancel_requested_reason = trim(_reason)
   where id = _obligation_id and status = 'open' and amount_settled_ugx = 0 and cancel_requested_by is null;
  if not found then
    raise exception 'Only an open obligation with nothing settled and no request waiting can be cancelled';
  end if;
end;
$$;

create function public.review_obligation_cancellation(_obligation_id uuid, _approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _o public.farmer_obligations;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide a cancellation' using errcode = 'insufficient_privilege';
  end if;
  select * into _o from public.farmer_obligations where id = _obligation_id for update;
  if _o.cancel_requested_by is null or _o.status <> 'open' then
    raise exception 'No cancellation is waiting for this obligation';
  end if;
  if not _approve then
    update public.farmer_obligations set cancel_requested_by = null, cancel_requested_reason = null where id = _o.id;
    return;
  end if;
  if _o.cancel_requested_by = auth.uid() then
    raise exception 'A different admin must approve this cancellation' using errcode = 'insufficient_privilege';
  end if;
  perform public.cancel_farmer_obligation(_o.id, _o.cancel_requested_reason);
end;
$$;

create function public.list_cancellable_obligations()
returns table (id uuid, kind public.farmer_obligation_kind, farmer_name text, principal_ugx bigint,
               cancel_requested_by uuid, cancel_requested_reason text)
language sql stable security definer set search_path = '' as $$
  select o.id, o.kind, f.full_name, o.principal_ugx, o.cancel_requested_by, o.cancel_requested_reason
    from public.farmer_obligations o join public.farmers f on f.id = o.farmer_id
   where public.can_read_all() and o.status = 'open' and o.amount_settled_ugx = 0
   order by o.created_at desc;
$$;

revoke execute on function public.cancel_farmer_obligation(uuid, text) from public, anon, authenticated;
revoke execute on function public.request_obligation_cancellation(uuid, text),
  public.review_obligation_cancellation(uuid, boolean), public.list_cancellable_obligations() from public, anon;
grant execute on function public.request_obligation_cancellation(uuid, text),
  public.review_obligation_cancellation(uuid, boolean), public.list_cancellable_obligations() to authenticated;
