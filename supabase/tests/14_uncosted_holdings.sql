-- Stock with no cost basis: it must not be able to stop a sale, a collection or
-- the storage-loss run, and the platform must be able to find out it exists.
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

-- ---------------------------------------------------------------------
-- 1. The platform can find the problem
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.eq((select count(*) from public.get_uncosted_holdings())::int, 1,
  'the uncosted holding is on the worklist');
select tests.eq((select grams_held from public.get_uncosted_holdings()), 50000::bigint,
  'with the grams that need a cost');
select tests.eq((select uncosted_investors from public.get_cost_basis_status()), 1,
  'the status view counts the investors affected');
select tests.ok(not (select can_sell_uncosted from public.get_cost_basis_status()),
  'out of the box, uncosted stock cannot move');
select tests.act_super();

-- An investor cannot see everyone's uncosted holdings.
select tests.act_as(3);
select tests.raises($$select * from public.get_uncosted_holdings()$$,
  '%admin or auditor%', 'an investor cannot list uncosted holdings');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 2. Strict: the sale is refused, as it was
-- ---------------------------------------------------------------------
-- Quoting is only a reservation; the cost is released when the trade executes.
select tests.act_as(3);
select * from public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 10000) \gset s_
select tests.raises(format('select public.execute_trade_quote(%L::uuid)', :'s_id'),
  '%No cost basis%', 'strict policy: executing a sale of uncosted stock is refused');
select tests.act_super();
select tests.ok(
  not exists (select 1 from public.lot_movements
              where owner_kind = 'investor' and owner_id = tests.uid(3)
                and movement_type = 'trade_sell'),
  'and the refusal left the holding untouched');

-- ---------------------------------------------------------------------
-- 3. Provisional: the investor can sell, and the shortfall is on the record
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.update_platform_settings('{"cost_release_policy": "provisional"}'::jsonb,
  'investors must be able to sell stock bought before cost basis existed');
select tests.act_super();

select tests.act_as(3);
select * from public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 10000) \gset u_
select public.execute_trade_quote(:'u_id'::uuid) as entry \gset
select tests.act_super();
select tests.ok(exists (select 1 from public.journal_entries where id = :'entry'::uuid),
  'provisional policy: the sale goes through and posts its ledger entry');
select tests.ok(
  exists (select 1 from public.lot_cost_movements
          where investor_id = tests.uid(3) and movement_type = 'trade_sell'
            and grams = 10000 and cost_ugx = 0),
  'the uncosted grams are recorded at zero cost rather than vanishing');
-- 50 kg held, 10 kg sold: the cost ledger must now agree with the stock ledger.
select tests.eq(
  (select sum(grams_remaining) from public.lot_cost_balances where investor_id = tests.uid(3))::bigint,
  (select coalesce(sum(m.grams), 0)::bigint from public.lot_movements m
   where m.lot_id = :'lot'::uuid and m.owner_kind = 'investor' and m.owner_id = tests.uid(3)),
  'the cost ledger still accounts for every gram the stock ledger says is held');

-- ---------------------------------------------------------------------
-- 4. Storage loss still refuses to write off stock nobody has costed
-- ---------------------------------------------------------------------
-- Provisional lets an investor move their own produce. It does not license the
-- platform to create a loss, and a tax deduction, out of stock with no cost.
-- The job runs as the service role (from cron), not as an admin.
select tests.act_super();
reset role;
set local role service_role;
-- The rate is a configurable policy; this test needs it on to exercise the cost check.
update public.platform_settings set storage_loss_bps_per_month = 100;
select tests.raises($$select public.post_daily_storage_loss(current_date)$$,
  '%no recorded cost%', 'the storage-loss job refuses uncosted stock even when provisional');
reset role;
select tests.act_as(1);

-- Recording the opening cost unblocks it.
select public.set_opening_cost(:'lot'::uuid, tests.uid(3), 40000, 1600,
  (now() at time zone 'Africa/Kampala')::date - 60, 'valued at the price the investor bought in at');
select tests.eq((select count(*) from public.get_uncosted_holdings())::int, 0,
  'once the cost is recorded the holding leaves the worklist');
select tests.act_super();
set local role service_role;
select public.post_daily_storage_loss(current_date);
reset role;
select tests.act_as(1);
select tests.ok(
  exists (select 1 from public.lot_cost_movements
          where investor_id = tests.uid(3) and movement_type = 'storage_loss'),
  'and storage loss can now be recorded against it');

-- ---------------------------------------------------------------------
-- 5. Recording an opening cost is deliberate
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.raises(
  format($$select public.set_opening_cost(%L::uuid, %L::uuid, 1000, 1500, current_date, '')$$, :'lot', tests.uid(4)),
  '%where the cost figure came from%', 'an opening cost must say where the figure came from');
select tests.raises(
  format($$select public.set_opening_cost(%L::uuid, %L::uuid, 1000, 0, current_date, 'guessed')$$, :'lot', tests.uid(4)),
  '%above zero%', 'and must be a real number');
select tests.raises(
  format($$select public.set_opening_cost(%L::uuid, %L::uuid, 1000, 1500, current_date + 30, 'future')$$, :'lot', tests.uid(4)),
  '%future%', 'a cost cannot be acquired in the future');

select tests.act_as(3);
select tests.raises(
  format($$select public.set_opening_cost(%L::uuid, %L::uuid, 1000, 1500, current_date, 'self-serving')$$, :'lot', tests.uid(3)),
  '%Only a platform admin%', 'an investor cannot set their own cost basis');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 6. A costed investor is untouched by any of this
-- ---------------------------------------------------------------------
select tests.act_as(4);
select * from public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 20000) \gset c_
select public.execute_trade_quote(:'c_id'::uuid) as e2 \gset
select tests.act_super();
select tests.ok(
  exists (select 1 from public.lot_cost_movements
          where investor_id = tests.uid(4) and movement_type = 'trade_sell' and cost_ugx > 0),
  'a holding with a cost basis still releases its real cost');

rollback;
