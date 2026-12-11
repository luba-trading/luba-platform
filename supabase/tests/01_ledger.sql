-- Money ledger rules: idempotent deposits, balanced entries, append-only history,
-- and that clients cannot write money tables or call the payment-callback function.
begin;

select tests.make_user(1);
select tests.approve_kyc(1);

-- A Mobile Money callback delivered twice credits once.
select public.confirm_momo_deposit(tests.uid(1), 100000, 'mtn', 'ref-1');
select public.confirm_momo_deposit(tests.uid(1), 100000, 'mtn', 'ref-1');
select tests.eq(tests.balance(1), 100000::bigint, 'a retried MoMo callback credits the wallet once');

select tests.raises($$select public.confirm_momo_deposit(tests.uid(1), 0, 'mtn', 'ref-2')$$,
  '%must be positive%', 'a zero deposit is refused');
select tests.raises($$select public.confirm_momo_deposit(tests.uid(1), 5000, 'mtn', '')$$,
  '%reference is required%', 'a deposit without a provider reference is refused');
select tests.eq(tests.balance(1), 100000::bigint, 'refused deposits leave the balance alone');
select tests.ok(tests.ledger_balanced(), 'every journal entry balances');

-- History cannot be rewritten, even by the database owner.
select tests.raises($$update public.journal_lines set debit = debit + 1$$,
  '%', 'journal lines cannot be updated');
select tests.raises($$delete from public.journal_entries$$,
  '%', 'journal entries cannot be deleted');
select tests.raises($$truncate public.journal_lines$$,
  '%', 'journal lines cannot be truncated');

-- An entry whose lines do not balance is rejected when the transaction settles.
select tests.raises($$
  with e as (insert into public.journal_entries (entry_type, reference, idempotency_key, memo)
             values ('adjustment', 'x', 'unbalanced-test', 'unbalanced') returning id)
  insert into public.journal_lines (entry_id, account_id, debit, credit)
  select e.id, public._wallet_account(tests.uid(1)), 0, 500 from e;
  set constraints all immediate
$$, '%balance%', 'an unbalanced journal entry is refused');

-- Signed-in users cannot touch money tables or fake a payment callback.
select tests.act_as(1);
select tests.raises($$insert into public.journal_entries (entry_type, reference, idempotency_key)
  values ('deposit', 'hack', 'hack')$$, '%permission denied%', 'a user cannot insert journal entries');
select tests.raises($$update public.journal_lines set credit = credit + 1000000$$,
  '%permission denied%', 'a user cannot edit journal lines');
select tests.raises($$select public.confirm_momo_deposit(tests.uid(1), 1000000, 'mtn', 'fake')$$,
  '%permission denied%', 'a user cannot call the payment-callback function');
select tests.act_super();
select tests.eq(tests.balance(1), 100000::bigint, 'the wallet is unchanged after those attempts');

-- Another investor cannot see this wallet's ledger lines.
select tests.make_user(2);
select public._wallet_account(tests.uid(1)) as wallet1 \gset
select tests.act_as(2);
select tests.eq((select count(*) from public.journal_lines where account_id = :'wallet1'::uuid), 0::bigint,
  'another investor cannot read this wallet''s ledger');
select tests.act_super();

rollback;
