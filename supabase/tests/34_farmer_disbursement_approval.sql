-- Farmer disbursement maker-checker: request/approve/cancel.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'hub_manager');

insert into public.hubs (code, name) values ('KLA2', 'Kampala 2');
select id as hub from public.hubs where code = 'KLA2' \gset
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(3));
insert into public.commodities (code, name, is_active) values ('BEANS2', 'Beans 2', true);

-- Register a farmer.
select tests.act_as(3);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer B', '0772000002', 'V', 'D') as farmer \gset

-- Request a consignment advance as admin 1.
select tests.act_as(1);
select (public.request_consignment_advance(
  :'farmer'::uuid, :'hub'::uuid, 15000, null, null,
  'mobile_money', 'MTN', '0772000002', null, null, 'ADV-REQ-1', 'advance request'
)).id as req_id \gset

select tests.eq(
  (select status::text from public.farmer_disbursement_requests where id = :'req_id'::uuid),
  'pending',
  'disbursement request is pending'
);

-- Self-approve must fail.
do $$
begin
  perform public.approve_farmer_disbursement((select id from public.farmer_disbursement_requests order by requested_at desc limit 1), null);
  raise exception 'should have failed';
exception when others then
  if sqlerrm not like '%different admin%' then
    raise;
  end if;
end $$;

-- Different admin approves.
select tests.act_as(2);
select public.approve_farmer_disbursement(:'req_id'::uuid, 'ok');

select tests.eq(
  (select status::text from public.farmer_disbursement_requests where id = :'req_id'::uuid),
  'approved',
  'disbursement request approved'
);

select tests.ok(
  (select result_obligation_id is not null from public.farmer_disbursement_requests where id = :'req_id'::uuid),
  'approval created an obligation'
);

-- Obligation exists and is open advance.
select tests.eq(
  (select kind::text from public.farmer_obligations where id = (select result_obligation_id from public.farmer_disbursement_requests where id = :'req_id'::uuid)),
  'consignment_advance',
  'approved advance creates consignment_advance obligation'
);

-- A second request can be cancelled.
select tests.act_as(1);
select (public.request_consignment_advance(
  :'farmer'::uuid, :'hub'::uuid, 5000, null, null,
  'mobile_money', 'MTN', '0772000002', null, null, 'ADV-REQ-2', 'to cancel'
)).id as req2 \gset

select tests.act_as(2);
select public.cancel_farmer_disbursement_request(:'req2'::uuid, 'not needed');
select tests.eq(
  (select status::text from public.farmer_disbursement_requests where id = :'req2'::uuid),
  'cancelled',
  'pending disbursement request can be cancelled'
);

select tests.act_super();
select tests.ok(tests.ledger_balanced(), 'ledger still balances');

rollback;
