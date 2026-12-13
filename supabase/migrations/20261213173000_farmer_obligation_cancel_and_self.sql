-- Farmer obligation cancellation + self-visibility
-- =================================================

-- Cancel an obligation (admin). Reverses the ledger posting when there is one.
create or replace function public.cancel_farmer_obligation(
  _obligation_id uuid,
  _reason text
) returns public.farmer_obligations
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o public.farmer_obligations;
  _acct uuid;
  _entry uuid;
  _rev uuid;
  _reason_clean text := nullif(trim(coalesce(_reason, '')), '');
  _row public.farmer_obligations;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can cancel farmer obligations' using errcode = 'insufficient_privilege';
  end if;
  if _reason_clean is null then
    raise exception 'Give a reason for cancelling';
  end if;

  select * into _o from public.farmer_obligations where id = _obligation_id for update;
  if not found then raise exception 'Obligation not found'; end if;
  if _o.status = 'cancelled' then return _o; end if;
  if _o.amount_settled_ugx > 0 then
    raise exception 'Cannot cancel an obligation that already has settlements/payments recorded';
  end if;

  _acct := public._farmer_account(_o.farmer_id);

  if _o.journal_entry_id is not null then
    -- Reverse the original posting.
    select id into _entry from public.journal_entries where id = _o.journal_entry_id;
    if found then
      insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by, reverses_entry_id)
      values ('reversal', coalesce(_o.reference, _o.id::text), 'cancel-obligation:' || _o.id::text,
              'Cancelled farmer obligation: ' || _reason_clean, _me, _o.journal_entry_id)
      returning id into _rev;

      -- Copy lines reversed.
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      select _rev, account_id, credit, debit
      from public.journal_lines
      where entry_id = _o.journal_entry_id;
    end if;
  end if;

  update public.farmer_obligations
     set status = 'cancelled',
         cancelled_by = _me,
         cancelled_at = now(),
         cancel_reason = _reason_clean
   where id = _o.id
  returning * into _row;

  return _row;
end;
$$;

revoke all on function public.cancel_farmer_obligation(uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_farmer_obligation(uuid, text) to authenticated;

-- Farmer self-view of obligations.
create or replace function public.get_my_farmer_obligations()
returns table (
  id uuid,
  kind public.farmer_obligation_kind,
  hub_name text,
  lot_code text,
  commodity_name text,
  principal_ugx bigint,
  amount_settled_ugx bigint,
  outstanding_ugx bigint,
  due_date date,
  status public.farmer_obligation_status,
  reference text,
  note text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _farmer_id uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select id into _farmer_id from public.farmers where user_id = _me;
  if _farmer_id is null then
    raise exception 'No farmer record is linked to this account';
  end if;

  return query
  select o.id, o.kind, h.name, l.lot_code, c.name,
         o.principal_ugx, o.amount_settled_ugx, (o.principal_ugx - o.amount_settled_ugx),
         o.due_date, o.status, o.reference, o.note, o.created_at
  from public.farmer_obligations o
  join public.hubs h on h.id = o.hub_id
  left join public.stock_lots l on l.id = o.lot_id
  left join public.commodities c on c.id = o.commodity_id
  where o.farmer_id = _farmer_id
  order by o.created_at desc
  limit 200;
end;
$$;

revoke all on function public.get_my_farmer_obligations() from public, anon;
grant execute on function public.get_my_farmer_obligations() to authenticated;

-- Farmer self-view of settlement summary.
create or replace function public.get_my_farmer_settlement()
returns table (
  farmer_name text,
  farmer_payable_balance_ugx bigint,
  consignment_priced_value_ugx bigint,
  consignment_unpriced_lots integer,
  outright_credit_outstanding_ugx bigint,
  consignment_advance_outstanding_ugx bigint,
  net_amount_due_to_farmer_ugx bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _farmer_id uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  select id into _farmer_id from public.farmers where user_id = _me;
  if _farmer_id is null then
    raise exception 'No farmer record is linked to this account';
  end if;

  return query
  select s.farmer_name, s.farmer_payable_balance_ugx, s.consignment_priced_value_ugx,
         s.consignment_unpriced_lots, s.outright_credit_outstanding_ugx,
         s.consignment_advance_outstanding_ugx, s.net_amount_due_to_farmer_ugx
  from public.get_farmer_settlement_summary(_farmer_id) s;
end;
$$;

revoke all on function public.get_my_farmer_settlement() from public, anon;
grant execute on function public.get_my_farmer_settlement() to authenticated;
