-- Monthly statement: the period is a Kampala month, the closing figures are as
-- at the end of that month rather than today, and an investor sees only their
-- own statement.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1);
select tests.make_user(2);
select tests.make_user(3, 'platform_admin');
select tests.approve_kyc(1);
select tests.approve_kyc(2);

-- ---------------------------------------------------------------------
-- 1. Money in the period
-- ---------------------------------------------------------------------
select tests.fund(1, 500000);
select public.confirm_momo_deposit(tests.uid(1), 300000, 'mtn', 'stmt-ref-1');
select tests.fund(2, 999000);

select tests.act_as(1);
select tests.eq((select count(*) from public.get_statement_money(current_date))::int, 2,
  'both deposits appear on the statement');
select tests.eq((select sum(amount_ugx)::bigint from public.get_statement_money(current_date)), 800000::bigint,
  'deposits add up to what was credited');
select tests.eq((select wallet_ugx from public.get_statement_summary(current_date)), 800000::bigint,
  'the closing balance matches the wallet');
select tests.ok(
  not exists (select 1 from public.get_statement_money(current_date) where amount_ugx = 999000),
  'another investor''s deposit is not on this statement');
select tests.ok(
  (select bool_and(receipt_ref ~ '^LB-[0-9]{6}-[0-9]{6}$') from public.get_statement_money(current_date)),
  'every row carries a reference in the printed form');

-- A period with no activity is empty, not an error.
select tests.eq(
  (select count(*) from public.get_statement_money((current_date - interval '3 months')::date))::int, 0,
  'a month with no activity returns nothing');

-- ---------------------------------------------------------------------
-- 2. The statement for an old month does not move when money arrives later
-- ---------------------------------------------------------------------
-- Everything above was posted now. Asking for next month must not include it.
select tests.eq(
  (select count(*) from public.get_statement_money((current_date + interval '1 month')::date))::int, 0,
  'asking for a later month does not pull in this month''s movements');
select tests.eq(
  (select count(*) from public.get_statement_money((current_date - interval '1 month')::date))::int, 0,
  'and asking for an earlier month returns nothing');

-- The closing balance is as at the period end, so an old month still shows the
-- balance as it stood then rather than today's.
select tests.eq(
  (select wallet_ugx from public.get_statement_summary((current_date - interval '1 month')::date)),
  0::bigint, 'the closing balance for a past month is the balance at that time');

-- ---------------------------------------------------------------------
-- 3. Produce and cost
-- ---------------------------------------------------------------------
-- Setup rows have to be written as the owner: RLS stops an ordinary user.
select tests.act_super();
insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs \gset
select id as maize from public.commodities \gset

select tests.act_as(3);
select public.publish_price(:'maize'::uuid, 1000, 900, 700, true, 'statement test');
select tests.act_super();

-- Stock arrives at the hub, then investor 1 buys 100 kg.
select tests.act_super();
select tests.make_user(5, 'hub_manager');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(5) from public.hubs;
select tests.act_as(5);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer F', '0772123456', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright',
  100000, 0, 0, :'farmer'::uuid, 'A', null, 700, 'statement-delivery', _payment_term_id => :'fixture_cash_term'::uuid);

select tests.act_as(1);
select * from public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 100000) \gset q_
select public.execute_trade_quote(:'q_id'::uuid);

select tests.eq(
  (select count(*) from public.get_statement_money(current_date) where entry_type = 'trade_buy')::int, 1,
  'the purchase appears as money out');
select tests.eq((select held_grams from public.get_statement_summary(current_date)), 100000::bigint,
  'and the grams bought are in the closing holdings');
select tests.eq((select held_cost_ugx from public.get_statement_summary(current_date)), 100000::bigint,
  'the closing cost basis is what was paid — 100 kg at 1,000/kg');

-- The period helpers themselves: a Kampala month boundary is midnight in
-- Kampala, which is 21:00 UTC the day before.
select tests.eq(
  public._statement_month_start('2026-12-01'::date) at time zone 'UTC',
  '2026-11-30 21:00'::timestamp,
  'a December statement starts at midnight on 1 December in Kampala');
select tests.eq(
  public._statement_month_end('2026-12-01'::date) at time zone 'UTC',
  '2026-12-31 21:00'::timestamp,
  'and ends at midnight on 1 January in Kampala — not UTC');

-- ---------------------------------------------------------------------
-- 4. One investor cannot ask for another's statement
-- ---------------------------------------------------------------------
select tests.act_as(2);
select tests.raises(
  format('select * from public.get_statement_money(current_date, %L::uuid)', tests.uid(1)),
  '%only see your own%', 'an investor cannot name another investor');
select tests.raises(
  format('select * from public.get_statement_summary(current_date, %L::uuid)', tests.uid(1)),
  '%only see your own%', 'and cannot ask for their closing balance either');

-- An admin may, because they are allowed to read everything.
select tests.act_as(3);
select tests.ok(
  (select wallet_ugx from public.get_statement_summary(current_date, tests.uid(1))) > 0,
  'an admin can pull an investor''s statement for support');
select tests.act_as(1);
select tests.eq(
  (select wallet_ugx from public.get_statement_summary(current_date)),
  699000::bigint,
  'the investor''s own closing balance is what the admin just saw');
select tests.act_as(3);
select tests.eq(
  (select wallet_ugx from public.get_statement_summary(current_date, tests.uid(1))),
  699000::bigint, 'an admin and the investor see the same closing balance');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 5. The functions are not reachable without signing in
-- ---------------------------------------------------------------------
select tests.raises($$select * from public.get_statement_money(current_date)$$,
  '%Not signed in%', 'a statement needs a signed-in investor');

rollback;
