-- Withdrawals: money is held on request and moves only through the approval and payout
-- steps; no one approves or pays out their own request; large ones need two admins;
-- the admin who approved cannot also record the payout.
begin;

update public.platform_settings set payout_destination_cooldown_hours = 0;  -- destinations usable at once

select tests.make_user(1); select tests.approve_kyc(1);          -- investor
select tests.make_user(2, 'platform_admin');                     -- admins
select tests.make_user(3, 'platform_admin');
select tests.make_user(4, 'platform_admin');
select tests.make_user(5, 'platform_admin'); select tests.approve_kyc(5);   -- admin who also invests
select tests.fund(1, 3000000);
select tests.fund(5, 200000);

select tests.act_as(1);
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '0772123456') as dest \gset
select tests.act_super();

-- Requesting holds the money straight away.
select tests.act_as(1);
select public.request_withdrawal('11111111-0000-0000-0000-000000000001', 100000, :'dest'::uuid) as w1 \gset
select tests.act_super();
select tests.eq(tests.balance(1), 2900000::bigint, 'requesting a withdrawal sets the money aside from the wallet');
select tests.eq((select status::text from public.withdrawal_requests where id = :'w1'::uuid), 'pending', 'a new request is pending');
select tests.ok(tests.ledger_balanced(), 'ledger still balances after the hold');

-- Retrying the same request does not hold twice.
select tests.act_as(1);
select tests.eq(public.request_withdrawal('11111111-0000-0000-0000-000000000001', 100000, :'dest'::uuid), :'w1'::uuid,
  'a retried request returns the same withdrawal');
select tests.act_super();
select tests.eq(tests.balance(1), 2900000::bigint, 'a retried request does not hold the money twice');

-- Limits and balance.
select tests.act_as(1);
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 100, %L::uuid)$$, :'dest'),
  '%minimum withdrawal%', 'below the minimum is refused');
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 6000000, %L::uuid)$$, :'dest'),
  '%maximum withdrawal%', 'above the maximum is refused');
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 2950000, %L::uuid)$$, :'dest'),
  '%Insufficient wallet balance%', 'more than the wallet holds is refused');
select tests.act_super();
select tests.eq(tests.balance(1), 2900000::bigint, 'refused requests change nothing');

-- Only admins review, and not their own request.
select tests.act_as(1);
select tests.raises(format($$select public.review_withdrawal(%L::uuid, true)$$, :'w1'),
  '%Only platform admins%', 'an investor cannot approve a withdrawal');
select tests.act_super();

-- Below the second-approval threshold: one approval, then a different admin pays out.
select tests.act_as(2);
select public.review_withdrawal(:'w1'::uuid, true);
select tests.eq((select status::text from public.withdrawal_requests where id = :'w1'::uuid), 'approved',
  'a small withdrawal is approved by one admin');
select tests.raises(format($$select public.complete_withdrawal(%L::uuid, true, 'MTN-REF-1')$$, :'w1'),
  '%another admin must record the payout%', 'the approving admin cannot also record the payout');
select tests.act_as(3);
select tests.raises(format($$select public.complete_withdrawal(%L::uuid, true, '')$$, :'w1'),
  '%transaction reference%', 'a payout needs the provider reference');
select public.complete_withdrawal(:'w1'::uuid, true, 'MTN-REF-1');
select tests.act_super();
select tests.eq((select status::text from public.withdrawal_requests where id = :'w1'::uuid), 'paid', 'a different admin can record the payout');
select tests.eq(tests.balance(1), 2900000::bigint, 'the wallet stays reduced once paid');
select tests.eq(public._account_balance(public._system_account('withdrawal_payable')), 0::bigint,
  'nothing is left waiting in withdrawals payable after the payout');
select tests.ok(tests.ledger_balanced(), 'ledger balances after the payout');

-- Large withdrawals need two different admins, and neither of them pays out.
select tests.act_as(1);
select public.request_withdrawal(gen_random_uuid(), 1000000, :'dest'::uuid) as w2 \gset
select tests.act_super();
select tests.eq((select needs_second_approval from public.withdrawal_requests where id = :'w2'::uuid), true,
  'UGX 1,000,000 needs a second approval');
select tests.act_as(2);
select public.review_withdrawal(:'w2'::uuid, true);
select tests.eq((select status::text from public.withdrawal_requests where id = :'w2'::uuid), 'pending',
  'one approval is not enough for a large withdrawal');
select tests.raises(format($$select public.review_withdrawal(%L::uuid, true)$$, :'w2'),
  '%second admin%', 'the same admin cannot give the second approval');
select tests.act_as(3);
select public.review_withdrawal(:'w2'::uuid, true);
select tests.eq((select status::text from public.withdrawal_requests where id = :'w2'::uuid), 'approved',
  'a second, different admin completes the approval');
select tests.raises(format($$select public.complete_withdrawal(%L::uuid, true, 'REF-2')$$, :'w2'),
  '%another admin%', 'the second approver cannot record the payout either');
select tests.act_as(2);
select tests.raises(format($$select public.complete_withdrawal(%L::uuid, true, 'REF-2')$$, :'w2'),
  '%another admin%', 'the first approver cannot record the payout');
select tests.act_as(4);
select public.complete_withdrawal(:'w2'::uuid, true, 'REF-2');
select tests.act_super();
select tests.eq((select status::text from public.withdrawal_requests where id = :'w2'::uuid), 'paid', 'a third admin records the payout');
select tests.eq(tests.balance(1), 1900000::bigint, 'two paid withdrawals reduced the wallet by both amounts');

-- Rejection and a failed payout both return the money.
select tests.act_as(1);
select public.request_withdrawal(gen_random_uuid(), 50000, :'dest'::uuid) as w3 \gset
select tests.act_as(2);
select tests.raises(format($$select public.review_withdrawal(%L::uuid, false)$$, :'w3'),
  '%reason for rejecting%', 'a rejection needs a reason');
select public.review_withdrawal(:'w3'::uuid, false, 'Name does not match');
select tests.act_super();
select tests.eq(tests.balance(1), 1900000::bigint, 'a rejected withdrawal returns the money');

select tests.act_as(1);
select public.request_withdrawal(gen_random_uuid(), 50000, :'dest'::uuid) as w4 \gset
select tests.act_as(2);
select public.review_withdrawal(:'w4'::uuid, true);
select tests.act_as(3);
select public.complete_withdrawal(:'w4'::uuid, false, null, 'Number not registered');
select tests.act_super();
select tests.eq((select status::text from public.withdrawal_requests where id = :'w4'::uuid), 'failed', 'a failed payout is recorded as failed');
select tests.eq(tests.balance(1), 1900000::bigint, 'a failed payout returns the money');

-- The investor can cancel before approval, but not after.
select tests.act_as(1);
select public.request_withdrawal(gen_random_uuid(), 50000, :'dest'::uuid) as w5 \gset
select public.cancel_withdrawal(:'w5'::uuid);
select tests.act_super();
select tests.eq(tests.balance(1), 1900000::bigint, 'cancelling a pending withdrawal returns the money');
select tests.act_as(1);
select public.request_withdrawal(gen_random_uuid(), 50000, :'dest'::uuid) as w6 \gset
select tests.act_as(2);
select public.review_withdrawal(:'w6'::uuid, true);
select tests.act_as(1);
select tests.raises(format($$select public.cancel_withdrawal(%L::uuid)$$, :'w6'),
  '%', 'an approved withdrawal can no longer be cancelled');
select tests.act_super();
select tests.ok(tests.ledger_balanced(), 'ledger balances at the end');

-- An admin who is also an investor cannot approve or pay out their own withdrawal.
select tests.act_as(5);
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'AIRTEL', '0752000111') as dest5 \gset
select public.request_withdrawal(gen_random_uuid(), 50000, :'dest5'::uuid) as w7 \gset
select tests.raises(format($$select public.review_withdrawal(%L::uuid, true)$$, :'w7'),
  '%your own withdrawal%', 'an admin cannot approve their own withdrawal');
select tests.act_as(2);
select public.review_withdrawal(:'w7'::uuid, true);
select tests.act_as(5);
select tests.raises(format($$select public.complete_withdrawal(%L::uuid, true, 'SELF')$$, :'w7'),
  '%your own withdrawal%', 'an admin cannot pay out their own withdrawal');
select tests.act_super();

-- Withdrawals need a verified account.
select tests.make_user(6);
select tests.fund(6, 100000);
select tests.act_as(6);
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '0772000000')$$,
  '%KYC-approved%', 'an unverified investor cannot save a destination, so cannot withdraw');
select tests.act_super();

rollback;
