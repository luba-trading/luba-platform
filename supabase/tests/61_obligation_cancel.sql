-- Cancelling a farmer obligation takes two admins.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select tests.act_as(1);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select tests.act_inside(1);
select (public.record_consignment_advance(:'farmer'::uuid, :'hub'::uuid, 20000, null, null, 'mobile_money', 'MTN', '0772000001', null, null, 'ADV-1')).id as adv \gset
select tests.act_as(1);
select tests.raises(format($$select public.cancel_farmer_obligation(%L, 'x')$$, :'adv'), '%permission denied%', 'no direct cancel');
select public.request_obligation_cancellation(:'adv'::uuid, 'entered twice');
select tests.raises(format($$select public.review_obligation_cancellation(%L, true)$$, :'adv'), '%different admin%', 'not your own request');
select tests.act_as(2);
select public.review_obligation_cancellation(:'adv'::uuid, true);
select tests.act_super();
select tests.eq((select status::text from public.farmer_obligations where id = :'adv'::uuid), 'cancelled', 'cancelled');
select tests.ok(tests.ledger_balanced(), 'ledger balances');
rollback;
