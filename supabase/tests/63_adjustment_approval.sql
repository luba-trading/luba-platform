-- Adjustments take two admins, and a retried request is recorded once.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select tests.act_as(1);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select tests.raises(format($$select public.record_farmer_settlement_adjustment(%L, 'other_credit', 5000, 'x')$$, :'farmer'),
  '%permission denied%', 'no direct adjustment');
select gen_random_uuid() as k \gset
select public.request_farmer_adjustment(:'k'::uuid, :'farmer'::uuid, 'other_credit', 5000, 'correction') as r \gset
select tests.eq(public.request_farmer_adjustment(:'k'::uuid, :'farmer'::uuid, 'other_credit', 5000, 'correction'),
  :'r'::uuid, 'a retry returns the same request');
select tests.raises(format($$select public.review_farmer_adjustment(%L, true)$$, :'r'), '%different admin%', 'not your own');
select tests.act_as(2);
select public.review_farmer_adjustment(:'r'::uuid, true);
select tests.act_super();
select tests.eq((select public._account_balance(public._farmer_account(:'farmer'::uuid)))::bigint, 5000::bigint, 'credited once');
select tests.ok(tests.ledger_balanced(), 'ledger balances');
rollback;
