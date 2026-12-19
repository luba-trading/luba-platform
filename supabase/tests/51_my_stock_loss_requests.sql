-- A requester sees their own stock-loss requests, the decision and its reason, and can
-- withdraw a pending one. Nobody else can see them or withdraw them, and a decided or
-- already-withdrawn request cannot be withdrawn or approved.
begin;
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset

select tests.make_user(1, 'platform_admin');          -- admin who also requests
select tests.make_user(2, 'hub_manager');             -- Kampala
select tests.make_user(3, 'platform_admin');          -- the other admin who decides
select tests.make_user(4, 'hub_manager');             -- another hub manager
select tests.make_user(5);                            -- investor

insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'KLA';
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'out-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot \gset

-- 1. A hub manager sees the requests they made, and only those.
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 10000, 'Water damage') as r1 \gset
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 5000, 'Spillage') as r2 \gset
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 2000, 'Rats') as r3 \gset
select tests.eq((select count(*) from public.list_my_stock_loss_requests())::int, 3, 'a hub manager sees their three requests');
select tests.eq((select lot_code is not null and hub_name = 'Kampala' and commodity_name = 'Maize'
                   from public.list_my_stock_loss_requests() where id = :'r1'::uuid),
  true, 'with the lot, hub and commodity');

select tests.act_as(4);
select tests.eq((select count(*) from public.list_my_stock_loss_requests())::int, 0,
  'another hub manager sees none of them');
select tests.raises(format($$select public.cancel_stock_loss_request(%L)$$, :'r1'),
  '%Only your own pending request%', 'and cannot withdraw them');
select tests.act_as(5);
select tests.eq((select count(*) from public.list_my_stock_loss_requests())::int, 0, 'nor can an investor see them');
select tests.raises(format($$select public.cancel_stock_loss_request(%L)$$, :'r1'),
  '%Only your own pending request%', 'or withdraw them');

-- 2. Admins and auditors cannot withdraw a request they did not make either.
select tests.act_as(1);
select tests.eq((select count(*) from public.list_my_stock_loss_requests())::int, 0,
  'an admin sees only their own requests here, not the hub manager''s');
select tests.raises(format($$select public.cancel_stock_loss_request(%L)$$, :'r1'),
  '%Only your own pending request%', 'and cannot withdraw the hub manager''s request');

-- 3. The requester withdraws a pending request.
select tests.act_as(2);
select public.cancel_stock_loss_request(:'r3'::uuid);
select tests.eq((select status from public.list_my_stock_loss_requests() where id = :'r3'::uuid), 'cancelled',
  'a withdrawn request shows as cancelled');
select tests.raises(format($$select public.cancel_stock_loss_request(%L)$$, :'r3'),
  '%Only your own pending request%', 'and cannot be withdrawn twice');

-- 4. A withdrawn request can no longer be approved, and no stock moved.
select tests.act_as(3);
select tests.raises(format($$select public.review_stock_loss(%L, true)$$, :'r3'),
  '%already cancelled%', 'an admin cannot approve a withdrawn request');
select tests.act_super();
select tests.eq((select coalesce(sum(grams), 0)::bigint from public.lot_movements
                  where lot_id = :'lot'::uuid and owner_kind = 'luba' and state = 'available'),
  100000::bigint, 'and the stock is untouched');

-- 5. The requester sees the outcome of a decision, with the reason and who made it.
select tests.act_as(3);
select public.review_stock_loss(:'r2'::uuid, false, 'Already counted in the stocktake');
select public.review_stock_loss(:'r1'::uuid, true, 'Checked on site');
select tests.act_as(2);
select tests.eq((select decision_note from public.list_my_stock_loss_requests() where id = :'r2'::uuid),
  'Already counted in the stocktake', 'a rejection shows the reason to the person who asked');
select tests.eq((select status from public.list_my_stock_loss_requests() where id = :'r2'::uuid), 'rejected', 'as rejected');
select tests.ok((select decided_by_name is not null and decided_at is not null
                   from public.list_my_stock_loss_requests() where id = :'r1'::uuid),
  'an approval shows who decided and when');

-- 6. A decided request cannot be withdrawn.
select tests.raises(format($$select public.cancel_stock_loss_request(%L)$$, :'r1'),
  '%Only your own pending request%', 'an approved request cannot be withdrawn');
select tests.raises(format($$select public.cancel_stock_loss_request(%L)$$, :'r2'),
  '%Only your own pending request%', 'nor a rejected one');

-- 7. Pending requests are listed first.
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 1000, 'New one') as r4 \gset
select tests.eq((select id from public.list_my_stock_loss_requests() limit 1), :'r4'::uuid,
  'a pending request is listed ahead of decided ones');

-- 8. Signed-out callers get nothing.
select tests.act_super();
select tests.ok(has_function_privilege('authenticated', 'public.list_my_stock_loss_requests()', 'execute'),
  'signed-in users can call it');
select tests.ok(not has_function_privilege('anon', 'public.list_my_stock_loss_requests()', 'execute'),
  'the public cannot');

rollback;
