-- Two-person recovery of consignment advances.
-- 'delivery': the farmer's later deliveries already net off the advance in the ledger, so
--   approval only marks it recovered, and only up to what the deliveries have covered.
-- 'mobile_money' / 'bank': the farmer paid Luba back, so approval also posts the money.

create table public.advance_recovery_requests (
  id uuid primary key default gen_random_uuid(),
  obligation_id uuid not null references public.farmer_obligations(id),
  amount_ugx bigint not null check (amount_ugx > 0),
  method text not null check (method in ('delivery', 'mobile_money', 'bank')),
  reference text not null,
  note text,
  status text not null default 'pending' check (status in ('pending', 'approved', 'cancelled')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  decision_note text,
  journal_entry_id uuid references public.journal_entries(id)
);
create unique index advance_recovery_one_pending on public.advance_recovery_requests (obligation_id) where status = 'pending';
alter table public.advance_recovery_requests enable row level security;
revoke all on public.advance_recovery_requests from anon, authenticated;
create trigger trg_audit_advance_recovery_requests
  after insert or update on public.advance_recovery_requests
  for each row execute function public.audit_row_change();
create trigger trg_no_delete_advance_recovery_requests
  before delete on public.advance_recovery_requests
  for each row execute function public.forbid_mutation();

create function public.request_advance_recovery(
  _obligation_id uuid, _amount_ugx bigint, _method text, _reference text, _note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _o public.farmer_obligations;
  _id uuid;
begin
  select * into _o from public.farmer_obligations where id = _obligation_id for update;
  if not (public.is_admin() or public.is_hub_manager_of(_o.hub_id)) then
    raise exception 'Only admins or the hub manager can request a recovery' using errcode = 'insufficient_privilege';
  end if;
  if _o.id is null or _o.kind <> 'consignment_advance' or _o.status not in ('open', 'partially_settled') then
    raise exception 'Choose an outstanding consignment advance';
  end if;
  if _amount_ugx is null or _amount_ugx <= 0 or _amount_ugx > _o.principal_ugx - _o.amount_settled_ugx then
    raise exception 'Enter an amount up to the outstanding % UGX', _o.principal_ugx - _o.amount_settled_ugx;
  end if;
  if nullif(trim(coalesce(_reference, '')), '') is null then
    raise exception 'A reference is required';
  end if;
  if exists (select 1 from public.advance_recovery_requests where obligation_id = _o.id and status = 'pending') then
    raise exception 'This advance already has a recovery waiting for approval';
  end if;
  insert into public.advance_recovery_requests (obligation_id, amount_ugx, method, reference, note, requested_by)
  values (_o.id, _amount_ugx, _method, trim(_reference), nullif(trim(_note), ''), auth.uid())
  returning id into _id;
  return _id;
end;
$$;

create function public.review_advance_recovery(_request_id uuid, _approve boolean, _note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  _r public.advance_recovery_requests;
  _o public.farmer_obligations;
  _acct uuid;
  _uncovered bigint;
  _unrecovered bigint;
  _entry uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide a recovery' using errcode = 'insufficient_privilege';
  end if;
  select * into _r from public.advance_recovery_requests where id = _request_id for update;
  if not found or _r.status <> 'pending' then raise exception 'This request is not waiting for a decision'; end if;

  if not _approve then
    if nullif(trim(coalesce(_note, '')), '') is null then raise exception 'Give a reason for cancelling'; end if;
  else
    if _r.requested_by = auth.uid() then
      raise exception 'A different admin must approve this recovery' using errcode = 'insufficient_privilege';
    end if;
    select * into _o from public.farmer_obligations where id = _r.obligation_id for update;
    if _o.status not in ('open', 'partially_settled') or _r.amount_ugx > _o.principal_ugx - _o.amount_settled_ugx then
      raise exception 'The advance changed since this request. Cancel it and request again.';
    end if;
    _acct := public._farmer_account(_o.farmer_id);
    perform 1 from public.money_accounts where id = _acct for update;

    if _r.method = 'delivery' then
      -- A negative balance is advance money that no delivery has covered yet.
      _uncovered := greatest(-public._account_balance(_acct), 0);
      select coalesce(sum(principal_ugx - amount_settled_ugx), 0) into _unrecovered
        from public.farmer_obligations
       where farmer_id = _o.farmer_id and kind = 'consignment_advance' and status in ('open', 'partially_settled');
      if _r.amount_ugx > _unrecovered - _uncovered then
        raise exception 'Deliveries have only covered % UGX of the outstanding advances',
          greatest(_unrecovered - _uncovered, 0);
      end if;
    else
      insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
      values ('adjustment', _r.reference, 'advance-recovery:' || _r.id::text, 'Consignment advance repaid', auth.uid())
      returning id into _entry;
      insert into public.journal_lines (entry_id, account_id, debit, credit) values
        (_entry, public._system_account(case when _r.method = 'bank' then 'bank_clearing' else 'momo_clearing' end::public.money_account_type), _r.amount_ugx, 0),
        (_entry, _acct, 0, _r.amount_ugx);
    end if;

    update public.farmer_obligations
       set amount_settled_ugx = amount_settled_ugx + _r.amount_ugx,
           status = case when amount_settled_ugx + _r.amount_ugx >= principal_ugx
                         then 'settled'::public.farmer_obligation_status
                         else 'partially_settled'::public.farmer_obligation_status end
     where id = _o.id;
  end if;

  update public.advance_recovery_requests
     set status = case when _approve then 'approved' else 'cancelled' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(_note), ''),
         journal_entry_id = _entry
   where id = _r.id;
end;
$$;

create function public.list_advance_recovery_requests()
returns table (id uuid, farmer_name text, hub_name text, amount_ugx bigint, method text,
               reference text, note text, requested_by uuid, requested_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, f.full_name, h.name, r.amount_ugx, r.method, r.reference, r.note, r.requested_by, r.requested_at
    from public.advance_recovery_requests r
    join public.farmer_obligations o on o.id = r.obligation_id
    join public.farmers f on f.id = o.farmer_id
    join public.hubs h on h.id = o.hub_id
   where r.status = 'pending' and (public.can_read_all() or public.is_hub_manager_of(o.hub_id))
   order by r.requested_at;
$$;

revoke execute on function public.request_advance_recovery(uuid, bigint, text, text, text),
  public.review_advance_recovery(uuid, boolean, text), public.list_advance_recovery_requests() from public, anon;
grant execute on function public.request_advance_recovery(uuid, bigint, text, text, text),
  public.review_advance_recovery(uuid, boolean, text), public.list_advance_recovery_requests() to authenticated;
