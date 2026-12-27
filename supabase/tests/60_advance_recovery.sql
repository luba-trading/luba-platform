-- Two-person recovery of consignment advances.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'hub_manager');
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(3));
select tests.act_as(3);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select tests.act_inside(1);
select (public.record_consignment_advance(:'farmer'::uuid, :'hub'::uuid, 20000, null, null, 'mobile_money', 'MTN', '0772000001', null, null, 'ADV-1')).id as adv \gset

select tests.act_as(3);
select public.request_advance_recovery(:'adv'::uuid, 5000, 'delivery', 'D-1') as d \gset
select tests.raises(format($$select public.review_advance_recovery(%L, true)$$, :'d'), '%Only platform admins%', 'a hub manager cannot approve');
select tests.act_as(1);
select tests.raises(format($$select public.review_advance_recovery(%L, true)$$, :'d'), '%only covered 0%', 'nothing delivered, so nothing to deduct');
select public.review_advance_recovery(:'d'::uuid, false, 'no delivery yet');

select public.request_advance_recovery(:'adv'::uuid, 20000, 'mobile_money', 'MM-1') as m \gset
select tests.raises(format($$select public.review_advance_recovery(%L, true)$$, :'m'), '%different admin%', 'not your own request');
select tests.act_as(2);
select public.review_advance_recovery(:'m'::uuid, true);
select tests.act_super();
select tests.eq((select status::text from public.farmer_obligations where id = :'adv'::uuid), 'settled', 'repaid advance is settled');
select tests.eq((select public._account_balance(public._farmer_account(:'farmer'::uuid)))::bigint, 0::bigint, 'the farmer owes nothing');
select tests.ok(tests.ledger_balanced(), 'ledger balances');
rollback;
