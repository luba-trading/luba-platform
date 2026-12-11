-- =====================================================================
-- Luba Commodity Trading Platform: Approver cannot also record the payout
--
-- Until now complete_withdrawal only refused the investor's own request.
-- Below withdrawal_second_approval_ugx a single admin could approve a
-- withdrawal and then mark it paid, so one person controlled both the
-- decision and its settlement. Now whoever gave an approval (first or
-- second) cannot record the payout; a different admin must.
--
-- Consequence: every withdrawal involves at least two admins. Keep two
-- active platform_admin accounts, or payouts will be blocked.
--
-- Same function and signature as 20261211090100, so existing grants are
-- kept. Only the guard after the self-withdrawal check is new.
-- =====================================================================
create or replace function public.complete_withdrawal(
  _request_id uuid, _paid boolean, _payout_reference text default null, _note text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _r      public.withdrawal_requests;
  _uid    uuid := auth.uid();
  _entry  uuid;
  _ref    text := nullif(trim(_payout_reference), '');
  _note_clean text := nullif(trim(_note), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can complete withdrawals' using errcode = 'insufficient_privilege';
  end if;

  select * into _r from public.withdrawal_requests where id = _request_id for update;
  if not found then raise exception 'Withdrawal not found'; end if;
  if _r.investor_id = _uid then
    raise exception 'You cannot complete your own withdrawal' using errcode = 'insufficient_privilege';
  end if;
  if _uid in (_r.first_approved_by, _r.second_approved_by) then
    raise exception 'You approved this withdrawal, so another admin must record the payout'
      using errcode = 'insufficient_privilege';
  end if;
  if _r.status <> 'approved' then
    raise exception 'This withdrawal is %, not approved', _r.status;
  end if;
  if _paid is null then
    raise exception 'Choose paid or failed';
  end if;

  if _paid then
    if _ref is null then
      raise exception 'Enter the Mobile Money or bank transaction reference';
    end if;

    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('withdrawal', _ref, 'withdrawal-payout:' || _r.id, 'Withdrawal paid out', _uid)
    returning id into _entry;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('withdrawal_payable'), _r.amount_ugx + _r.fee_ugx, 0),
      (_entry, public._system_account(
                 case when _r.method = 'bank' then 'bank_clearing' else 'momo_clearing' end::public.money_account_type),
               0, _r.amount_ugx);
    if _r.fee_ugx > 0 then
      insert into public.journal_lines (entry_id, account_id, debit, credit)
      values (_entry, public._system_account('fee_revenue'), 0, _r.fee_ugx);
    end if;

    update public.withdrawal_requests
       set status = 'paid', decided_by = _uid, decided_at = now(), decision_note = _note_clean,
           payout_reference = _ref, settlement_entry_id = _entry
     where id = _r.id;
  else
    if _note_clean is null then
      raise exception 'Give a reason the payout failed';
    end if;
    update public.withdrawal_requests
       set status = 'failed', decided_by = _uid, decided_at = now(), decision_note = _note_clean,
           settlement_entry_id = public._reverse_withdrawal_hold(_r, 'Withdrawal payout failed, money returned: ' || _note_clean)
     where id = _r.id;
  end if;
end;
$$;
