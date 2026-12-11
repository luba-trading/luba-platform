-- Saved payout destinations: KYC needed, a cooldown before first use, per-investor privacy,
-- soft removal only, and no way to withdraw to anything that is not a saved destination.
begin;

select tests.make_user(1); select tests.approve_kyc(1);
select tests.make_user(2); select tests.approve_kyc(2);
select tests.make_user(3);                                   -- not verified
select tests.fund(1, 500000);

-- Default settings (assumptions): 24 h cooldown, 5 destinations.
select tests.eq((select payout_destination_cooldown_hours from public.platform_settings), 24, 'default cooldown is 24 hours');
select tests.eq((select payout_destination_max from public.platform_settings), 5, 'default limit is 5 destinations');

-- Saving needs a verified account.
select tests.act_as(3);
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '0772000000')$$,
  '%KYC-approved%', 'an unverified investor cannot save a destination');

-- Saving, normalising, and idempotency.
select tests.act_as(1);
select public.add_payout_destination('22222222-0000-0000-0000-000000000001', 'mobile_money', 'mtn', '0772 123 456') as d1 \gset
select tests.eq(public.add_payout_destination('22222222-0000-0000-0000-000000000001', 'mobile_money', 'mtn', '0772 123 456'),
  :'d1'::uuid, 'a retried save returns the same destination');
select tests.act_super();
select tests.eq((select momo_number from public.payout_destinations where id = :'d1'::uuid), '256772123456',
  'a Ugandan number is stored in 256 format');
select tests.eq((select momo_network from public.payout_destinations where id = :'d1'::uuid), 'MTN', 'the network is stored in capitals');
select tests.eq((select count(*) from public.payout_destinations where investor_id = tests.uid(1)), 1::bigint,
  'the retry did not create a second row');
select tests.ok((select usable_from between now() + interval '23 hours 59 minutes' and now() + interval '24 hours 1 minute'
                   from public.payout_destinations where id = :'d1'::uuid),
  'a new destination becomes usable after the cooldown');

-- The cooldown blocks withdrawals to a new destination.
select tests.act_as(1);
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 10000, %L::uuid)$$, :'d1'),
  '%can be used from%', 'a destination inside its cooldown cannot be withdrawn to');
select tests.act_super();
select tests.eq(tests.balance(1), 500000::bigint, 'the blocked withdrawal held nothing');

-- Input checks and duplicates.
select tests.act_as(1);
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '12345')$$,
  '%Ugandan mobile number%', 'a bad mobile number is refused');
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'ORANGE', '0772000000')$$,
  '%MTN or Airtel%', 'an unknown network is refused');
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'bank', null, null, 'Stanbic', '', '9030001')$$,
  '%bank, account name and account number%', 'a bank destination needs all three fields');
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '256772123456')$$,
  '%already saved%', 'the same number cannot be saved twice');
select public.add_payout_destination(gen_random_uuid(), 'bank', null, null, 'Stanbic', 'Test User 1', '9030 0012 3456') as d2 \gset
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'bank', null, null, 'STANBIC', 'Test User 1', '903000123456')$$,
  '%already saved%', 'the same bank account cannot be saved twice, whatever the capitals or spaces');
select tests.act_super();
select tests.eq((select bank_account_number from public.payout_destinations where id = :'d2'::uuid), '903000123456',
  'spaces are removed from the account number');

-- The limit.
update public.platform_settings set payout_destination_max = 2;
select tests.act_as(1);
select tests.raises($$select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'AIRTEL', '0752000111')$$,
  '%up to 2 payout destinations%', 'the saved-destination limit is enforced');
select tests.act_super();
update public.platform_settings set payout_destination_max = 5;

-- After the cooldown a destination works, and the withdrawal keeps its own copy of the details.
update public.platform_settings set payout_destination_cooldown_hours = 0;
select tests.act_as(1);
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'AIRTEL', '0752000111') as d3 \gset
select public.request_withdrawal(gen_random_uuid(), 10000, :'d3'::uuid) as w1 \gset
select public.remove_payout_destination(:'d3'::uuid);
select tests.act_super();
select tests.eq((select momo_number from public.withdrawal_requests where id = :'w1'::uuid), '256752000111',
  'a withdrawal keeps its destination details after the destination is removed');
select tests.eq((select destination_id from public.withdrawal_requests where id = :'w1'::uuid), :'d3'::uuid,
  'a withdrawal records which saved destination it used');

-- Removed destinations cannot be used; removal is soft and can be repeated only once.
select tests.act_as(1);
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 10000, %L::uuid)$$, :'d3'),
  '%saved payout destinations%', 'a removed destination cannot be withdrawn to');
select tests.raises(format($$select public.remove_payout_destination(%L::uuid)$$, :'d3'),
  '%not found%', 'removing an already removed destination says so');
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'AIRTEL', '0752000111');
select tests.act_super();
select tests.eq((select count(*) from public.payout_destinations where momo_number = '256752000111'), 2::bigint,
  'the number can be saved again after removal, and the old row is kept');

-- Withdrawing to a number typed in, or to someone else's destination, is impossible.
select tests.ok(to_regprocedure('public.request_withdrawal(uuid,bigint,public.withdrawal_method,text,text,text,text,text)') is null,
  'the old free-text withdrawal function is gone');
select tests.act_as(2);
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 10000, %L::uuid)$$, :'d1'),
  '%saved payout destinations%', 'an investor cannot withdraw to another investor''s destination');
select tests.raises($$select public.remove_payout_destination(null)$$,
  '%not found%', 'removing nothing is refused');
select tests.eq((select count(*) from public.payout_destinations), 0::bigint,
  'an investor cannot see another investor''s destinations');
select tests.act_super();
select tests.raises(format($$select tests.act_as(2); select public.remove_payout_destination(%L::uuid)$$, :'d1'),
  '%not found%', 'an investor cannot remove another investor''s destination');
select tests.act_super();

-- Direct table access is closed; only the functions can change destinations.
select tests.act_as(1);
select tests.raises($$insert into public.payout_destinations (investor_id, client_request_id, method, momo_network, momo_number, usable_from)
  values (tests.uid(1), gen_random_uuid(), 'mobile_money', 'MTN', '256772999999', now())$$,
  '%permission denied%', 'a user cannot insert a destination directly');
select tests.raises($$update public.payout_destinations set usable_from = now() - interval '1 day'$$,
  '%permission denied%', 'a user cannot shorten a cooldown directly');
select tests.act_super();
select tests.raises($$update public.payout_destinations set momo_number = '256772999999' where id = $$ || quote_literal(:'d1'),
  '%can only be removed%', 'even the database owner cannot change a saved number');
select tests.raises($$update public.payout_destinations set usable_from = now() where id = $$ || quote_literal(:'d1'),
  '%can only be removed%', 'even the database owner cannot shorten a cooldown');
select tests.raises($$delete from public.payout_destinations$$, '%', 'destinations cannot be deleted');

-- Functions are not open to signed-out callers.
select tests.ok(not has_function_privilege('anon', 'public.add_payout_destination(uuid, public.withdrawal_method, text, text, text, text, text)', 'execute'),
  'signed-out callers cannot save destinations');
select tests.ok(not has_function_privilege('anon', 'public.request_withdrawal(uuid, bigint, uuid)', 'execute'),
  'signed-out callers cannot request withdrawals');

-- Every save and removal is audited.
select tests.ok(exists (select 1 from public.audit_log where table_name = 'payout_destinations' and action = 'INSERT'),
  'saving a destination is audited');
select tests.ok(exists (select 1 from public.audit_log where table_name = 'payout_destinations' and action = 'UPDATE'),
  'removing a destination is audited');

rollback;
