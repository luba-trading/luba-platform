-- A stock loss is requested by one person and approved by a different admin.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3, 'platform_admin');

insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'KLA';
select id as hub from public.hubs where code = 'KLA' \gset
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer A', '0772000001', 'V', 'D') as farmer \gset
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'out-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot \gset
create function pg_temp.avail() returns bigint language sql as
  $$ select coalesce(sum(grams), 0)::bigint from public.lot_movements where lot_id = (select id from public.stock_lots limit 1) and owner_kind = 'luba' and state = 'available' $$;

-- No one can write stock off directly any more.
select tests.raises(format($$select public.record_stock_loss(%L, 'luba', null, 'available', 1000, 'spill')$$, :'lot'), '%permission denied%',
  'the direct write-off is closed to signed-in users');

-- A request changes nothing until it is approved.
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 30000, 'Water damage') as req \gset
select tests.eq(pg_temp.avail(), 100000::bigint, 'a request does not move stock');
select tests.raises(format($$select public.request_stock_loss(%L, 'luba', null, 'available', 999999999, 'too much')$$, :'lot'), '%available%',
  'a request for more than is held is refused');
select tests.raises(format($$select public.review_stock_loss(%L, true)$$, :'req'), '%Only platform admins%',
  'the hub manager cannot approve their own request');

select tests.act_as(1);
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 5000, 'Spillage') as own \gset
select tests.raises(format($$select public.review_stock_loss(%L, true)$$, :'own'), '%different admin%',
  'an admin cannot approve a loss they requested');
select tests.raises(format($$select public.review_stock_loss(%L, false)$$, :'req'), '%Add a note%',
  'a rejection needs a reason');

select tests.act_as(3);
select public.review_stock_loss(:'req'::uuid, true);
select tests.eq(pg_temp.avail(), 70000::bigint, 'approval removes the stock');
select tests.raises(format($$select public.review_stock_loss(%L, true)$$, :'req'), '%already approved%',
  'a request cannot be approved twice');

select public.review_stock_loss(:'own'::uuid, false, 'Not verified');
select tests.eq(pg_temp.avail(), 70000::bigint, 'a rejection removes nothing');

-- If stock has gone since the request, approval is refused.
select tests.act_as(2);
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 60000, 'Rain') as big \gset
select tests.act_as(1);
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 50000, 'Theft') as other \gset
select tests.act_as(3);
select public.review_stock_loss(:'other'::uuid, true);
select tests.raises(format($$select public.review_stock_loss(%L, true)$$, :'big'), '%no longer be approved%',
  'approval re-checks the balance');

rollback;
