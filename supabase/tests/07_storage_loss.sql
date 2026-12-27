-- Storage loss and cost basis: a purchase records what the grams cost, a sale and a
-- collection release it, storage loss takes weight from every owner of a lot and
-- releases the matching investor cost, the job can never run twice for one day, and
-- the portfolio separates cost, market value, realised and unrealised.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1); select tests.approve_kyc(1);      -- investor A
select tests.make_user(2); select tests.approve_kyc(2);      -- investor B
select tests.make_user(4, 'platform_admin');
select tests.make_user(5, 'hub_manager');
select tests.fund(1, 5000000);
select tests.fund(2, 5000000);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(5) from public.hubs;
select id as hub from public.hubs \gset
select id as maize from public.commodities \gset

-- 200 kg of maize at the hub, bought by Luba outright at a farmer price of 1,000/kg.
select tests.act_as(4);
select public.publish_price(:'maize'::uuid, 2000, 1500, 1000, true, 'test setup');
select tests.act_as(5);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer F', '0772123456', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 200000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'ref1', _payment_term_id => :'fixture_cash_term'::uuid);
select tests.act_super();

-- ---------------------------------------------------------------------
-- 1. A buy records cost at the quoted price
-- ---------------------------------------------------------------------
select tests.act_as(1);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 100000)).id as q1 \gset
select public.execute_trade_quote(:'q1'::uuid);
select tests.act_super();
select tests.eq((select sum(grams_remaining)::bigint from public.lot_cost_balances where investor_id = tests.uid(1)),
  100000::bigint, 'the 100 kg bought is costed');
-- 100 kg at 2,000 = UGX 200,000 of cost
select tests.eq((select sum(cost_remaining_ugx)::bigint from public.lot_cost_balances where investor_id = tests.uid(1)),
  200000::bigint, 'cost basis is the price actually paid');
select tests.eq((select count(*) from public.lot_costs where investor_id = tests.uid(1) and investor_id is not null),
  1::bigint, 'one cost row, because the stock came from one lot');
select tests.eq(public._account_balance(public._wallet_account(tests.uid(1))),
  5000000::bigint - 201000::bigint, 'the buyer paid 200,000 plus the 1,000 fee');

-- ---------------------------------------------------------------------
-- 2. A sell releases cost and reports realised profit
-- ---------------------------------------------------------------------
-- Investor A sells 40 kg back at 1,500/kg => UGX 60,000 gross, less 1,000 fee.
select tests.act_as(1);
select (public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 40000)).id as s1 \gset
select public.execute_trade_quote(:'s1'::uuid);
select tests.act_super();
select tests.eq((select sum(grams_remaining)::bigint from public.lot_cost_balances where investor_id = tests.uid(1)),
  60000::bigint, '40 kg sold leaves 60 kg costed');
-- 40 kg cost 80,000 and sold for 60,000 => realised loss of 20,000 on the trade
select tests.eq((select sum(cost_ugx)::bigint from public.lot_cost_movements
                 where investor_id = tests.uid(1) and movement_type = 'trade_sell'),
  80000::bigint, 'the cost of the grams sold is released');
select tests.act_as(1);
-- 59,000 credited (60,000 less the 1,000 fee) against 80,000 of cost basis:
-- realised P&L includes the fee, because the fee is money the investor lost.
select tests.eq((select realised_pnl_ugx from public.get_investor_portfolio() where commodity_id = :'maize'::uuid),
  -21000::bigint, 'selling below purchase price shows as a realised loss');
select tests.eq((select held_grams from public.get_investor_portfolio() where commodity_id = :'maize'::uuid),
  60000::bigint, 'the portfolio reports the holding');
select tests.eq((select cost_basis_ugx from public.get_investor_portfolio() where commodity_id = :'maize'::uuid),
  120000::bigint, 'and what it cost');
select tests.eq((select market_value_ugx from public.get_investor_portfolio() where commodity_id = :'maize'::uuid),
  90000::bigint, '60 kg valued at the 1,500/kg Luba pays');
select tests.eq((select unrealised_pnl_ugx from public.get_investor_portfolio() where commodity_id = :'maize'::uuid),
  -30000::bigint, 'unrealised loss is kept separate from realised');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 3. Storage loss: applied to every owner, once a day, never twice
-- ---------------------------------------------------------------------
select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000)).id as q2 \gset
select public.execute_trade_quote(:'q2'::uuid);
select tests.act_super();

-- Luba holds 90 kg after the two buys and one sell (200 - 100 - 50 + 40);
-- investor A holds 60 kg and investor B 50 kg, so 200 kg in total.
select sum(grams) as before_loss
from public.lot_balances where owner_kind in ('luba', 'investor') and commodity_id = :'maize'::uuid
  and state = 'available' \gset
select tests.eq(:'before_loss'::bigint, 200000::bigint, '200 kg is held across Luba and investors');

select public.post_storage_loss(:'hub'::uuid, :'maize'::uuid, date '2026-12-01', false) as lost \gset
select tests.ok(:'lost'::bigint > 0, 'a day of storage loss is posted');

select sum(grams) as after_loss
from public.lot_balances where owner_kind in ('luba', 'investor') and commodity_id = :'maize'::uuid
  and state = 'available' \gset
select tests.eq(:'before_loss'::bigint - :'after_loss'::bigint, :'lost'::bigint,
  'exactly the posted amount left the hub');

select tests.ok(
  (select count(distinct owner_kind) from public.lot_movements
   where movement_type = 'storage_loss' and commodity_id = :'maize'::uuid) = 2,
  'both Luba and the investors lost weight, not just one owner');

select tests.ok(
  exists (select 1 from public.lot_movements
          where movement_type = 'storage_loss' and owner_kind = 'luba' and commodity_id = :'maize'::uuid),
  'Luba stock shrinks too: the loss follows the physical grain');

select tests.eq(public.post_storage_loss(:'hub'::uuid, :'maize'::uuid, date '2026-12-01', false)::bigint,
  0::bigint, 'a second run for the same day posts nothing');
select tests.eq((select count(*) from public.storage_loss_postings
                 where hub_id = :'hub'::uuid and commodity_id = :'maize'::uuid and loss_date = date '2026-12-01'),
  1::bigint, 'and records the day once');

-- Investor weight and cost both came down by the same proportion.
select tests.ok(
  (select sum(grams_remaining)::bigint from public.lot_cost_balances where investor_id = tests.uid(1)) < 60000,
  'the investor lost weight as well as Luba');
select tests.ok(
  (select sum(cost_remaining_ugx)::bigint from public.lot_cost_balances where investor_id = tests.uid(1)) < 120000,
  'and the cost behind that weight was released');
select tests.act_as(1);
select tests.ok(
  (select realised_pnl_ugx from public.get_investor_portfolio() where commodity_id = :'maize'::uuid) < -21000,
  'the released cost shows up as a realised loss, not a silent hole');
select tests.act_super();

-- A dry day is recorded, so the job is provably complete for the day.
select public.post_storage_loss(:'hub'::uuid, :'maize'::uuid, date '2026-12-02', true) as dry \gset
select tests.eq((select count(*) from public.storage_loss_postings
                 where hub_id = :'hub'::uuid and commodity_id = :'maize'::uuid and loss_date = date '2026-12-02'),
  0::bigint, 'a dry run posts nothing and records nothing');

-- Nobody but the platform may post a loss.
select tests.act_as(1);
select tests.raises(format($$select public.post_storage_loss(%L::uuid, %L::uuid, date '2026-12-03', false)$$, :'hub', :'maize'),
  '%permission denied%', 'an investor cannot even call the storage-loss job');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 4. Collection releases cost
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_collection(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid,
       10000, 'Test User 1', '0772123456', null) as c1 \gset
select tests.act_as(4);
select public.review_collection(:'c1'::uuid, true, 'ok');
-- The hub manager never sees the code (RLS): the investor reads it out to them.
select tests.act_inside(1);
select collection_code as code from public.collection_requests where id = :'c1'::uuid \gset
select tests.act_inside(5);
select public.release_collection(:'c1'::uuid, :'code') as released \gset
select tests.eq(:'released'::text, 'released'::text, 'the collection is released');
select tests.act_super();
select tests.ok(
  (select coalesce(sum(cost_ugx), 0) from public.lot_cost_movements
   where investor_id = tests.uid(1) and movement_type = 'collection') > 0,
  'collected produce has its cost released too');
select tests.act_inside(1);
select tests.eq(
  (select sum(grams_remaining)::bigint from public.lot_cost_balances where investor_id = tests.uid(1)),
  (select held_grams from public.get_investor_portfolio() where commodity_id = :'maize'::uuid),
  'costed grams and physical holdings agree for that investor');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 5. Cost can never be spent twice
-- ---------------------------------------------------------------------
select tests.raises(
  format($$select public._release_lot_cost((select lot_id from public.lot_costs where investor_id = %L::uuid order by id limit 1), %L::uuid, 999999999, 'trade_sell')$$,
         tests.uid(1), tests.uid(1)),
  '%No cost basis%', 'releasing more cost than was paid is refused');

-- ---------------------------------------------------------------------
-- 6. Exceptional loss needs an admin and a reason
-- ---------------------------------------------------------------------
select tests.act_inside(5);
select tests.raises(
  format($$select public.post_exceptional_loss((select lot_id from public.lot_costs where investor_id = %L::uuid order by id limit 1), 'investor', %L::uuid, 1000, 'fire')$$,
         tests.uid(1), tests.uid(1)),
  '%Only platform admins can post an exceptional loss%', 'a hub manager cannot post an exceptional loss');
select tests.act_inside(4);
select tests.raises(
  format($$select public.post_exceptional_loss((select lot_id from public.lot_costs where investor_id = %L::uuid order by id limit 1), 'investor', %L::uuid, 1000, '  ')$$,
         tests.uid(1), tests.uid(1)),
  '%Record what happened%', 'an exceptional loss needs a reason');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 7. The storage charge is off until it is switched on, and then it bills once
-- ---------------------------------------------------------------------
select tests.eq(public.post_storage_charges(date '2026-12-01')::bigint, 0::bigint, 'no charge while charges are disabled');

update public.commodities set storage_charge_ugx_per_kg_month = 100 where id = :'maize'::uuid;
update public.platform_settings set storage_charges_enabled = true;

select public.post_storage_charges(date '2026-12-01') as charged \gset
select tests.ok(:'charged'::int >= 1, 'the charge is posted once enabled');
select tests.eq(public.post_storage_charges(date '2026-12-01')::bigint, 0::bigint,
  'and never twice for the same month');
select tests.ok(
  (select count(*) from public.journal_entries where entry_type = 'storage_charge') >= 1,
  'the charge is a normal money-ledger entry');
select tests.ok(tests.ledger_balanced(), 'the ledger still balances after a charge');
select tests.ok(
  (select sum(amount_ugx)::bigint from public.storage_charges) > 0,
  'the charge is recorded per investor and commodity');

-- A charge cannot push an investor below zero: a wallet with less than the
-- charge is skipped rather than going overdrawn.
select tests.eq(
  (select count(*) from public.money_accounts a
   where a.account_type = 'investor_wallet'
     and public._account_balance(a.id) < 0)::bigint,
  0::bigint, 'no investor wallet is left overdrawn');

rollback;
