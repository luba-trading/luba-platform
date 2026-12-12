-- Marketing-agent referrals, bulk-buyer offers and the auditor reports: every function is
-- called as the right role and refused for the wrong one, and the figures add up.
begin;

select tests.make_user(2, 'marketing_agent');
select tests.make_user(3);                                   -- referred investor
select tests.make_user(4, 'platform_admin');
select tests.make_user(5, 'auditor');
select tests.make_user(6, 'bulk_buyer');
select tests.make_user(7);                                   -- plain investor
update public.profiles set phone = '256772000003', full_name = 'Amina Nakato' where id = tests.uid(3);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true), ('RICE', 'Rice', false);
select id as maize from public.commodities where code = 'MAIZE' \gset
select id as rice  from public.commodities where code = 'RICE'  \gset

-- ---------------------------------------------------------------- referrals
select tests.act_as(7);
select tests.raises($$select public.ensure_my_referral_code()$$, '%Only marketing agents%', 'a plain investor has no referral code');
select tests.raises($$select public.get_my_referrals()$$, '%Only marketing agents%', 'a plain investor cannot list referrals');

select tests.act_as(2);
select public.ensure_my_referral_code() as code \gset
select tests.ok(:'code' ~ '^[A-Z0-9]{8}$', 'an agent gets an 8-character code');
select tests.eq(public.ensure_my_referral_code(), :'code', 'asking again returns the same code');
select tests.raises(format($$select public.claim_referral_code(%L)$$, :'code'), '%own referral code%', 'an agent cannot use their own code');

select tests.act_as(3);
select tests.raises($$select public.claim_referral_code('NOSUCHCODE')$$, '%not valid%', 'an unknown code is refused');
select tests.raises($$select public.claim_referral_code('  ')$$, '%Enter a referral code%', 'a blank code is refused');
select public.claim_referral_code(lower(:'code')) as attribution \gset
select tests.eq(public.claim_referral_code(:'code'), :'attribution'::uuid, 'claiming again returns the same attribution');
select tests.eq((select count(*) from public.investor_referrals)::int, 1, 'one attribution only');
select tests.raises($$update public.investor_referrals set code = 'X'$$, '%permission denied%', 'a client cannot edit an attribution');

select tests.act_as(2);
select tests.eq((select count(*) from public.get_my_referrals())::int, 1, 'the agent sees the referred investor');
select tests.ok((select referred_contact from public.get_my_referrals()) like '2567****03', 'the investor''s phone is masked for the agent');
select tests.ok((select not activated and not has_deposited and not has_traded from public.get_my_referrals()), 'a new referral is not yet active');
select tests.eq((select total_referrals from public.get_my_referral_summary()), 1::bigint, 'summary counts the referral');
select tests.eq((select calculated_earnings_ugx from public.get_my_referral_summary()), 0::bigint, 'no earnings while the bonus is zero');

select tests.act_super();
select tests.approve_kyc(3);
select tests.act_as(7);
select tests.raises($$select public.admin_set_referral_bonus(2000)$$, '%Only platform admins%', 'an investor cannot set the bonus');
select tests.act_as(4);
select public.admin_set_referral_bonus(2000);
select tests.raises($$select public.admin_set_referral_bonus(-1)$$, '%zero or a positive%', 'a negative bonus is refused');
select tests.eq((select count(*) from public.admin_list_referrals())::int, 1, 'an admin sees every referral');
select tests.act_as(2);
select tests.eq((select activated_referrals from public.get_my_referral_summary()), 1::bigint, 'KYC approval activates the referral');
select tests.eq((select calculated_earnings_ugx from public.get_my_referral_summary()), 2000::bigint, 'earnings are activated referrals times the bonus');
select tests.raises($$select public.admin_list_referrals()$$, '%Only admins and auditors%', 'an agent cannot read the admin list');
select tests.act_as(5);
select tests.eq((select count(*) from public.admin_list_referrals())::int, 1, 'an auditor can read the referral list');

-- ----------------------------------------------------------- bulk offers
select tests.act_as(7);
select tests.raises(format($$select public.submit_bulk_offer(gen_random_uuid(), %L, null, 1000000, 1500)$$, :'maize'),
  '%Only bulk buyers%', 'an investor cannot submit a bulk offer');
select tests.raises($$select public.get_my_bulk_offers()$$, '%Only bulk buyers%', 'an investor cannot list bulk offers');

select tests.act_as(6);
select gen_random_uuid() as req \gset
select public.submit_bulk_offer(:'req'::uuid, :'maize'::uuid, null, 5000000, 1500, 'weekly') as offer \gset
select tests.eq(public.submit_bulk_offer(:'req'::uuid, :'maize'::uuid, null, 5000000, 1500, 'weekly'), :'offer'::uuid, 'a retried submission is not duplicated');
select tests.raises(format($$select public.submit_bulk_offer(gen_random_uuid(), %L, null, 0, 1500)$$, :'maize'), '%quantity greater than zero%', 'zero quantity refused');
select tests.raises(format($$select public.submit_bulk_offer(gen_random_uuid(), %L, null, 1000, 0)$$, :'maize'), '%offer price%', 'zero price refused');
select tests.raises(format($$select public.submit_bulk_offer(gen_random_uuid(), %L, null, 1000, 1500)$$, :'rice'), '%active commodity%', 'an inactive commodity is refused');
select tests.eq((select count(*) from public.get_my_bulk_offers())::int, 1, 'the buyer sees their offer');
select tests.raises($$select public.review_bulk_offer(gen_random_uuid(), 'accepted', 'x')$$, '%Only platform admins%', 'a buyer cannot decide an offer');
select tests.raises($$select public.admin_list_bulk_offers()$$, '%Only admins and auditors%', 'a buyer cannot read the admin list');

select tests.act_as(4);
select tests.raises(format($$select public.review_bulk_offer(%L, 'accepted')$$, :'offer'), '%Add a note%', 'a decision needs a note');
select tests.raises(format($$select public.review_bulk_offer(%L, 'pending', 'x')$$, :'offer'), '%Invalid review status%', 'an admin cannot move an offer back to pending');
select public.review_bulk_offer(:'offer'::uuid, 'under_review');
select public.review_bulk_offer(:'offer'::uuid, 'accepted', 'Agreed for January');
select tests.raises(format($$select public.review_bulk_offer(%L, 'rejected', 'changed mind')$$, :'offer'), '%already been decided%', 'a decided offer is final');
select tests.eq((select count(*) from public.admin_list_bulk_offers('accepted'))::int, 1, 'the admin list filters by status');

select tests.act_as(6);
select tests.raises(format($$select public.cancel_bulk_offer(%L)$$, :'offer'), '%Only pending or under-review%', 'an accepted offer cannot be cancelled');
select public.submit_bulk_offer(gen_random_uuid(), :'maize'::uuid, null, 100000, 1400) as offer2 \gset
select public.cancel_bulk_offer(:'offer2'::uuid);
select tests.eq((select status::text from public.bulk_purchase_offers where id = :'offer2'::uuid), 'cancelled', 'a pending offer can be cancelled');

-- ------------------------------------------------------------ auditor reports
select tests.act_super();
select tests.fund(3, 50000);
select tests.act_as(5);
select tests.ok((select count(*) from public.report_transaction_log(current_date - 1, current_date + 1)) >= 2, 'the auditor reads the transaction log');
select tests.ok((select sum(debit_ugx) = sum(credit_ugx) from public.report_transaction_log(current_date - 1, current_date + 1)), 'the log balances');
select tests.ok((select count(*) from public.report_notification_dispatch(current_date - 1, current_date + 1)) >= 0, 'the auditor reads the dispatch log');
select tests.eq((select count(*) from public.report_bulk_offers(current_date - 1, current_date + 1))::int, 2, 'the auditor reads both bulk offers');
select tests.raises($$update public.bulk_purchase_offers set status = 'rejected'$$, '%permission denied%', 'an auditor cannot edit offers');

select tests.act_as(7);
select tests.raises($$select * from public.report_transaction_log(current_date - 1, current_date + 1)$$, '%Only admins and auditors%', 'an investor cannot read the transaction log');
select tests.raises($$select * from public.report_notification_dispatch(current_date - 1, current_date + 1)$$, '%Only admins and auditors%', 'an investor cannot read the dispatch log');
select tests.raises($$select * from public.report_bulk_offers(current_date - 1, current_date + 1)$$, '%Only admins and auditors%', 'an investor cannot read the offer report');

select tests.act_super();
rollback;
