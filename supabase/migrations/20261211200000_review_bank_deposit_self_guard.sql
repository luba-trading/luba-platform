-- =====================================================================
-- Luba Commodity Trading Platform: No self-review of bank deposits
--
-- review_withdrawal, complete_withdrawal, review_kyc and release_collection
-- already refuse to act on the reviewer's own request. review_bank_deposit
-- did not: an admin who also holds a wallet could submit a deposit with
-- any proof file and approve it, crediting their own wallet with money
-- that never reached the bank. Same function and signature, so the
-- existing grants are kept.
-- =====================================================================
create or replace function public.review_bank_deposit(
  _request_id uuid, _approve boolean, _note text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _req public.bank_deposit_requests;
  _entry uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review deposits' using errcode = 'insufficient_privilege';
  end if;

  select * into _req from public.bank_deposit_requests where id = _request_id for update;
  if not found then raise exception 'Deposit request not found'; end if;
  if _req.investor_id = auth.uid() then
    raise exception 'You cannot review your own deposit' using errcode = 'insufficient_privilege';
  end if;
  if _req.status <> 'pending' then raise exception 'Deposit request already %', _req.status; end if;

  if _approve then
    insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
    values ('deposit', _req.bank_reference, 'bank:' || _req.id, 'Bank deposit (proof approved)', auth.uid())
    returning id into _entry;

    insert into public.journal_lines (entry_id, account_id, debit, credit) values
      (_entry, public._system_account('bank_clearing'), _req.amount_ugx, 0),
      (_entry, public._wallet_account(_req.investor_id), 0, _req.amount_ugx);
  end if;

  update public.bank_deposit_requests
     set status = case when _approve then 'approved' else 'rejected' end::public.deposit_request_status,
         reviewed_by = auth.uid(), reviewed_at = now(), review_note = _note,
         journal_entry_id = _entry
   where id = _request_id;

  return _entry;
end;
$$;
