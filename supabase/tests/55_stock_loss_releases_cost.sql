-- Approving a stock loss of an investor's produce releases its cost basis with the grams, and
-- refuses to write off produce whose cost nobody knows. Luba's own stock has no cost basis to release.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3);                                   -- investor with a legacy holding
select tests.make_user(4);                                   -- investor with a normal holding
select tests.approve_kyc(2);
select tests.approve_kyc(3);
select tests.approve_kyc(4);
select tests.fund(3, 500000);
select tests.fund(4, 500000);

select tests.act_super();
select tests.act_as(1);
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset
select id as maize from public.commodities \gset
select tests.act_super();
insert into public.hub_managers (hub_id, user_id) values (:'hub'::uuid, tests.uid(2));

select tests.act_as(1);
select public.publish_price(:'maize'::uuid, 2000, 1800, 1000, true, 'setup');
select tests.act_super();

-- 200 kg at the hub owned by the platform.
select tests.act_as(2);
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  200000, 0, 0, null, 'A', null, 1500, 'stock-1', _payment_term_id => :'fixture_cash_term'::uuid)).id as lot \gset
select tests.act_super();

-- Investor 4 buys normally, so they have a cost basis.
select tests.act_as(4);
select * from public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 100000) \gset n_
select public.execute_trade_quote(:'n_id'::uuid);
select tests.act_super();

-- Investor 3 stands in for a holding from before cost basis existed: grams, and
-- deliberately no lot_costs row.
insert into public.lot_movements
  (lot_id, movement_group, hub_id, commodity_id, owner_kind, owner_id, state, grams, movement_type, reference)
values (:'lot'::uuid, gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
        'investor', tests.uid(3), 'available', 50000, 'opening_balance', 'legacy');


select tests.make_user(5, 'platform_admin');         -- the second admin who decides some requests

-- ---------------------------------------------------------------------
-- 1. A cost basis goes with the grams
-- ---------------------------------------------------------------------
select tests.act_super();
select (select sum(grams_remaining) from public.lot_cost_balances where investor_id = tests.uid(4) and lot_id = :'lot'::uuid)::bigint as before_g,
       (select sum(cost_remaining_ugx) from public.lot_cost_balances where investor_id = tests.uid(4) and lot_id = :'lot'::uuid)::bigint as before_c,
       (select cost_ugx_per_kg from public.lot_costs where investor_id = tests.uid(4) and lot_id = :'lot'::uuid limit 1)::bigint as cpk \gset
select tests.eq(:'before_g'::bigint, 100000::bigint, 'investor 4 starts with 100 kg of cost basis');

select tests.act_as(2);
select public.request_stock_loss(:'lot'::uuid, 'investor', tests.uid(4), 'available', 10000, 'Water damage') as r1 \gset
select tests.act_as(1);
select public.review_stock_loss(:'r1'::uuid, true, 'Confirmed on site');
select tests.act_super();
select tests.eq((select coalesce(sum(grams), 0) from public.lot_movements
                  where owner_kind = 'investor' and owner_id = tests.uid(4) and lot_id = :'lot'::uuid)::bigint,
  90000::bigint, 'the investor now holds 90 kg');
select tests.eq((select sum(grams_remaining) from public.lot_cost_balances
                  where investor_id = tests.uid(4) and lot_id = :'lot'::uuid)::bigint,
  90000::bigint, 'and the cost basis covers exactly the 90 kg they hold');
select tests.eq((select sum(cost_ugx) from public.lot_cost_movements
                  where investor_id = tests.uid(4) and lot_id = :'lot'::uuid and movement_type = 'storage_loss')::bigint,
  ((10000 * :'cpk'::bigint + 500) / 1000)::bigint, 'the cost released is the cost of the 10 kg that was lost');
select tests.eq((select sum(cost_remaining_ugx) from public.lot_cost_balances
                  where investor_id = tests.uid(4) and lot_id = :'lot'::uuid)::bigint,
  :'before_c'::bigint - ((10000 * :'cpk'::bigint + 500) / 1000)::bigint, 'and the rest of the cost is still carried');
select tests.eq((select reference from public.lot_cost_movements
                  where investor_id = tests.uid(4) and movement_type = 'storage_loss' limit 1),
  'stock_loss_request:' || :'r1', 'the release says which request caused it');

-- ---------------------------------------------------------------------
-- 2. Nothing is released unless it is approved, or when the stock is Luba's own
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.request_stock_loss(:'lot'::uuid, 'investor', tests.uid(4), 'available', 5000, 'Spillage') as r2 \gset
select public.request_stock_loss(:'lot'::uuid, 'luba', null, 'available', 5000, 'Rats') as r3 \gset
select tests.act_as(1);
select public.review_stock_loss(:'r2'::uuid, false, 'Counted already');
select public.review_stock_loss(:'r3'::uuid, true, 'Confirmed');
select tests.act_super();
select tests.eq((select sum(grams_remaining) from public.lot_cost_balances
                  where investor_id = tests.uid(4) and lot_id = :'lot'::uuid)::bigint,
  90000::bigint, 'a rejected request releases no cost');
select tests.eq((select count(*) from public.lot_cost_movements where movement_type = 'storage_loss')::int, 1,
  'and a loss of Luba''s own stock releases none either: it has no cost basis');

-- ---------------------------------------------------------------------
-- 3. Produce with no recorded cost cannot be written off by approving a loss
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.request_stock_loss(:'lot'::uuid, 'investor', tests.uid(3), 'available', 20000, 'Fire') as r4 \gset
select tests.act_as(1);
select tests.raises(format($$select public.review_stock_loss(%L, true, 'x')$$, :'r4'),
  '%has no recorded cost%', 'approving a loss of a holding with no recorded cost is refused');
select tests.act_super();
select tests.eq((select status from public.stock_loss_requests where id = :'r4'::uuid), 'pending',
  'the request stays pending');
select tests.eq((select coalesce(sum(grams), 0) from public.lot_movements
                  where owner_kind = 'investor' and owner_id = tests.uid(3) and lot_id = :'lot'::uuid)::bigint,
  50000::bigint, 'and the investor''s grams are untouched: the refusal undid the movement');

-- Once the cost is recorded, the same request can be approved and releases it.
select tests.act_as(1);
select public.set_opening_cost(:'lot'::uuid, tests.uid(3), 50000, 1200, date '2026-10-01', 'Valuation');
select tests.act_as(5);
select public.review_stock_loss(:'r4'::uuid, true, 'Costed first');
select tests.act_super();
select tests.eq((select sum(grams_remaining) from public.lot_cost_balances
                  where investor_id = tests.uid(3) and lot_id = :'lot'::uuid)::bigint,
  30000::bigint, 'after recording the cost, the approval releases the 20 kg that was lost');

rollback;
