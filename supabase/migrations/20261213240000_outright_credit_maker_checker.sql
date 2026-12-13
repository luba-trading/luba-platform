-- Maker-checker for direct outright-credit recording (Workstream 1)
-- -----------------------------------------------------------------
-- Hub managers/admins request credit terms; a different admin approves and
-- posts the obligation+journal. Prevents one-person direct credit posting.

do $$ begin
  create type public.farmer_credit_request_status as enum ('pending','approved','cancelled');
exception when duplicate_object then null; end $$;

create table if not exists public.farmer_credit_requests (
  id uuid primary key default gen_random_uuid(),
  lot_id uuid not null references public.stock_lots(id) on delete restrict,
  farmer_id uuid not null references public.farmers(id) on delete restrict,
  hub_id uuid not null references public.hubs(id) on delete restrict,
  amount_ugx bigint not null check (amount_ugx > 0),
  due_date date,
  note text,
  reference text,
  status public.farmer_credit_request_status not null default 'pending',
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  cancelled_by uuid references auth.users(id),
  cancelled_at timestamptz,
  cancel_reason text,
  obligation_id uuid references public.farmer_obligations(id)
);

alter table public.farmer_credit_requests enable row level security;
drop policy if exists farmer_credit_requests_select on public.farmer_credit_requests;
create policy farmer_credit_requests_select on public.farmer_credit_requests
  for select to authenticated
  using (public.is_admin() or public.can_read_all() or public.is_hub_manager_of(hub_id));
drop policy if exists farmer_credit_requests_no_write on public.farmer_credit_requests;
create policy farmer_credit_requests_no_write on public.farmer_credit_requests
  for all to authenticated using (false) with check (false);

revoke all on public.farmer_credit_requests from anon, authenticated;
grant select on public.farmer_credit_requests to authenticated;

create index if not exists farmer_credit_requests_status_idx on public.farmer_credit_requests(status, requested_at desc);
create index if not exists farmer_credit_requests_hub_idx on public.farmer_credit_requests(hub_id, requested_at desc);

create unique index if not exists farmer_credit_requests_lot_active_uidx
  on public.farmer_credit_requests(lot_id)
  where status <> 'cancelled';

drop trigger if exists trg_audit_farmer_credit_requests on public.farmer_credit_requests;
create trigger trg_audit_farmer_credit_requests after insert or update or delete on public.farmer_credit_requests
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_farmer_credit_requests on public.farmer_credit_requests;
create trigger trg_no_delete_farmer_credit_requests before delete on public.farmer_credit_requests
  for each row execute function public.forbid_mutation();

create or replace function public.request_outright_credit(
  _lot_id uuid,
  _due_date date default null,
  _note text default null,
  _reference text default null
) returns public.farmer_credit_requests
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _lot public.stock_lots;
  _amount bigint;
  _existing public.farmer_credit_requests;
  _ob public.farmer_obligations;
  _row public.farmer_credit_requests;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select * into _lot from public.stock_lots where id = _lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if not (public.is_admin() or public.is_hub_manager_of(_lot.hub_id)) then
    raise exception 'You can only request credit terms at a hub you manage' using errcode = 'insufficient_privilege';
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

  select * into _ob
  from public.farmer_obligations
  where lot_id = _lot_id and kind = 'outright_credit' and status <> 'cancelled'
  limit 1;
  if found then
    raise exception 'Credit terms are already recorded for this lot';
  end if;

  select * into _existing
  from public.farmer_credit_requests
  where lot_id = _lot_id and status <> 'cancelled'
  limit 1;
  if found then
    return _existing; -- idempotent
  end if;

  _amount := (_lot.accepted_grams * _lot.farmer_price_per_kg_ugx + 500) / 1000;
  if _amount <= 0 then
    raise exception 'The accepted quantity and price do not produce a payable amount';
  end if;

  insert into public.farmer_credit_requests (
    lot_id, farmer_id, hub_id, amount_ugx, due_date, note, reference, requested_by
  ) values (
    _lot.id, _lot.farmer_id, _lot.hub_id, _amount, _due_date,
    nullif(trim(coalesce(_note,'')),''), nullif(trim(coalesce(_reference,'')),''), _me
  ) returning * into _row;

  return _row;
end;
$$;

revoke all on function public.request_outright_credit(uuid,date,text,text) from public, anon, authenticated;
grant execute on function public.request_outright_credit(uuid,date,text,text) to authenticated;

create or replace function public.approve_outright_credit(
  _request_id uuid,
  _decision_note text default null
) returns public.farmer_obligations
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _r public.farmer_credit_requests;
  _lot public.stock_lots;
  _acct uuid;
  _entry uuid;
  _ob public.farmer_obligations;
  _amount bigint;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can approve outright credit' using errcode = 'insufficient_privilege';
  end if;
  select * into _r from public.farmer_credit_requests where id = _request_id for update;
  if not found then raise exception 'Credit request not found'; end if;
  if _r.status <> 'pending' then
    raise exception 'This credit request is %, not pending', _r.status;
  end if;
  if _r.requested_by = _me then
    raise exception 'A different admin must approve a credit request you created' using errcode = 'insufficient_privilege';
  end if;

  select * into _lot from public.stock_lots where id = _r.lot_id;
  if not found then raise exception 'Lot not found'; end if;
  if _lot.arrangement <> 'outright' then
    raise exception 'Only outright purchases can be recorded as farmer credit';
  end if;
  if _lot.farmer_id is null then
    raise exception 'This lot has no farmer';
  end if;
  if _lot.farmer_price_per_kg_ugx is null or _lot.farmer_price_per_kg_ugx <= 0 then
    raise exception 'Set the farmer price on the lot before approving credit terms';
  end if;

  _amount := (_lot.accepted_grams * _lot.farmer_price_per_kg_ugx + 500) / 1000;
  if _amount <= 0 then
    raise exception 'The accepted quantity and price do not produce a payable amount';
  end if;

  -- Guard against a direct record existing.
  if exists (select 1 from public.farmer_obligations o where o.lot_id = _lot.id and o.kind = 'outright_credit' and o.status <> 'cancelled') then
    raise exception 'Credit terms are already recorded for this lot';
  end if;

  _acct := public._farmer_account(_lot.farmer_id);
  perform 1 from public.money_accounts where id = _acct for update;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values (
    'adjustment',
    coalesce(_r.reference, 'outright-credit:' || _lot.id::text),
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
    'outright_credit', _lot.farmer_id, _lot.hub_id, _lot.id, _lot.commodity_id, _amount,
    _r.due_date, 'open',
    coalesce(nullif(trim(coalesce(_decision_note,'')),''), _r.note),
    _r.reference, _me, _entry
  ) returning * into _ob;

  update public.farmer_credit_requests
     set status = 'approved', approved_by = _me, approved_at = now(), obligation_id = _ob.id
   where id = _r.id;

  return _ob;
end;
$$;

revoke all on function public.approve_outright_credit(uuid,text) from public, anon, authenticated;
grant execute on function public.approve_outright_credit(uuid,text) to authenticated;

create or replace function public.cancel_outright_credit_request(_request_id uuid, _reason text)
returns public.farmer_credit_requests
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _r public.farmer_credit_requests;
  _reason_clean text := nullif(trim(coalesce(_reason,'')),'');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can cancel a credit request' using errcode = 'insufficient_privilege';
  end if;
  if _reason_clean is null then raise exception 'Give a reason for cancelling'; end if;
  select * into _r from public.farmer_credit_requests where id = _request_id for update;
  if not found then raise exception 'Credit request not found'; end if;
  if _r.status <> 'pending' then
    raise exception 'This credit request is %, not pending', _r.status;
  end if;
  update public.farmer_credit_requests
     set status = 'cancelled', cancelled_by = _me, cancelled_at = now(), cancel_reason = _reason_clean
   where id = _r.id
  returning * into _r;
  return _r;
end;
$$;

revoke all on function public.cancel_outright_credit_request(uuid,text) from public, anon, authenticated;
grant execute on function public.cancel_outright_credit_request(uuid,text) to authenticated;

create or replace function public.list_outright_credit_requests(_status public.farmer_credit_request_status default null)
returns table (
  id uuid,
  lot_id uuid,
  lot_code text,
  farmer_id uuid,
  farmer_name text,
  hub_name text,
  commodity_name text,
  amount_ugx bigint,
  due_date date,
  note text,
  reference text,
  status public.farmer_credit_request_status,
  requested_by_name text,
  requested_at timestamptz,
  approved_by_name text,
  approved_at timestamptz,
  cancel_reason text
)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.lot_id, l.lot_code, r.farmer_id, f.full_name, h.name, c.name,
         r.amount_ugx, r.due_date, r.note, r.reference, r.status,
         rp.full_name, r.requested_at, ap.full_name, r.approved_at, r.cancel_reason
  from public.farmer_credit_requests r
  join public.stock_lots l on l.id = r.lot_id
  join public.farmers f on f.id = r.farmer_id
  join public.hubs h on h.id = r.hub_id
  left join public.commodities c on c.id = l.commodity_id
  left join public.profiles rp on rp.id = r.requested_by
  left join public.profiles ap on ap.id = r.approved_by
  where (public.is_admin() or public.can_read_all() or public.is_hub_manager_of(r.hub_id))
    and (_status is null or r.status = _status)
  order by case when r.status = 'pending' then 0 else 1 end, r.requested_at desc
  limit 500;
$$;

revoke all on function public.list_outright_credit_requests(public.farmer_credit_request_status) from public, anon, authenticated;
grant execute on function public.list_outright_credit_requests(public.farmer_credit_request_status) to authenticated;
