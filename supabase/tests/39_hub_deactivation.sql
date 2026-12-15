-- Hub closure: two admins, live blockers, permission boundary, audit and reactivation.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'hub_manager');
insert into public.hubs(code,name) values ('H1','Hub one'), ('H2','Hub two');
select id as h1 from public.hubs where code='H1' \gset
select id as h2 from public.hubs where code='H2' \gset
select tests.act_as(3);
select tests.raises(format($$select public.request_hub_deactivation(%L, 'close')$$, :'h1'), '%Only admins%', 'a hub manager cannot request closure');
select tests.act_as(1);
select tests.raises(format($$update public.hubs set is_active=false where id=%L$$, :'h1'), '%permission denied%', 'direct hub deactivation is denied');
select tests.raises(format($$delete from public.hubs where id=%L$$, :'h2'), '%permission denied%', 'deleting a hub cannot bypass approval');
select tests.raises(format($$select public.request_hub_deactivation(%L, '')$$, :'h1'), '%reason%', 'closure needs a reason');
select public.request_hub_deactivation(:'h1'::uuid, 'Hub closure') as req \gset
select tests.raises(format($$select public.review_hub_deactivation(%L,true)$$, :'req'), '%different admin%', 'requester cannot approve their own request');
select tests.act_as(2);
select public.create_stocktake_session(:'h1'::uuid) as st \gset
select tests.ok(exists(select 1 from public.hub_deactivation_blockers(:'h1'::uuid) where blocker='Open stocktakes' and count=1), 'open stocktakes are shown');
select tests.raises(format($$select public.review_hub_deactivation(%L,true)$$, :'req'), '%Open stocktakes%', 'an open stocktake blocks approval');
select tests.ok((select is_active from public.hubs where id=:'h1'::uuid), 'blocked closure leaves hub active');
select tests.act_super();
update public.stocktake_sessions set status='cancelled' where id=(:'st'::public.stocktake_sessions).id;
select tests.act_as(2);
select public.review_hub_deactivation(:'req'::uuid, true);
select tests.ok(not (select is_active from public.hubs where id=:'h1'::uuid), 'another admin can close an empty hub');
select tests.raises(format($$select public.create_stocktake_session(%L)$$, :'h1'), '%inactive%', 'cannot create work at an inactive hub');
select public.reactivate_hub(:'h1'::uuid);
select tests.ok((select is_active from public.hubs where id=:'h1'::uuid), 'an admin can reactivate a hub');
select tests.act_as(1);
select public.request_hub_deactivation(:'h1'::uuid, 'Second request') as req2 \gset
select public.cancel_hub_deactivation(:'req2'::uuid);
select tests.eq((select status from public.hub_deactivation_requests where id=:'req2'::uuid), 'cancelled', 'the requester can cancel');
rollback;

-- An associated farmer's payable blocks this hub even when the debt arose elsewhere.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
insert into public.hubs(code,name) values ('H1','Hub one'), ('H2','Hub two');
select id as h1 from public.hubs where code='H1' \gset
select id as h2 from public.hubs where code='H2' \gset
insert into public.commodities(code,name) values ('BEAN','Beans');
select id as com from public.commodities where code='BEAN' \gset
select id as credit from public.agreement_term_options where field='payment' and arrangement='outright' and label='Credit 30 days' \gset
select tests.act_as(1);
select public.register_farmer(gen_random_uuid(), :'h1'::uuid, 'Farmer A', '0772111222', 'V', 'D') as farmer \gset
select (public.receive_delivery(gen_random_uuid(), :'h2'::uuid, :'com'::uuid, 'outright', 10000, 0, 0, :'farmer'::uuid, null, null, 1000, null, _payment_term_id => :'credit'::uuid)).id as lot \gset
select public.request_hub_deactivation(:'h1'::uuid, 'Close') as req \gset
select tests.act_super();
select id as credit_request from public.farmer_credit_requests where lot_id = :'lot'::uuid \gset
select tests.act_as(2);
select public.approve_outright_credit(:'credit_request'::uuid);
select tests.ok(exists(select 1 from public.hub_deactivation_blockers(:'h1'::uuid) where blocker='Associated farmers with unsettled balances' and count=1), 'a shared farmer balance blocks the registration hub');
select tests.raises(format($$select public.review_hub_deactivation(%L,true)$$, :'req'), '%Associated farmers with unsettled balances%', 'a shared farmer debt blocks closure');
select tests.ok(exists(select 1 from public.hub_deactivation_blockers(:'h2'::uuid) where blocker='Stock balances (any owner or state)'), 'stock at the other hub is detected');
rollback;
