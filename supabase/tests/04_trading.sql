-- Trading: quotes lock the price, trades move money and stock together and never create
-- or destroy either, retries do nothing twice, and unverified or unfunded users are stopped.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1); select tests.approve_kyc(1);          -- investor with funds
select tests.make_user(2); select tests.approve_kyc(2);          -- investor with almost none
select tests.make_user(3);                                       -- not verified
select tests.make_user(4, 'platform_admin');
select tests.make_user(5, 'hub_manager');
select tests.fund(1, 500000);
select tests.fund(2, 1000);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(5) from public.hubs;
select id as hub from public.hubs \gset
select id as maize from public.commodities \gset

-- Investors buy at 1,800/kg and sell back at 1,500/kg; 100 kg arrives at the hub.
select tests.act_as(4);
select public.publish_price(:'maize'::uuid, 1800, 1500, 1000, true, 'test setup');
select tests.act_as(5);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer F', '0772123456', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'ref1', _payment_term_id => :'fixture_cash_term'::uuid);
select tests.act_super();
select sum(grams) as stock_before from public.lot_balances \gset
select tests.eq(:'stock_before'::bigint, 100000::bigint, 'the hub holds the delivered 100 kg');

-- Gatekeeping.
select tests.act_as(3);
select tests.raises(format($$select public.create_trade_quote('buy', %L::uuid, %L::uuid, 10000)$$, :'maize', :'hub'),
  '%KYC-approved%', 'an unverified investor cannot trade');
select tests.act_as(2);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000)).id as poor_q \gset
select tests.raises(format($$select public.execute_trade_quote(%L::uuid)$$, :'poor_q'),
  '%Insufficient wallet balance%', 'a buyer cannot spend more than the wallet holds');
select tests.act_super();
select tests.eq(tests.balance(2), 1000::bigint, 'the failed purchase took no money');

-- A buy.
select tests.act_as(1);
select * from public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000) \gset q_
select tests.act_super();
select tests.eq(:'q_gross_ugx'::bigint, 36000::bigint, '20 kg at 1,800/kg is UGX 36,000 before the fee');

-- A later price change must not touch a quote already given.
select tests.act_as(4);
select public.publish_price(:'maize'::uuid, 2500, 2000, 1000, true, 'price moved');
select tests.act_as(1);
select public.execute_trade_quote(:'q_id'::uuid) as e1 \gset
select tests.eq(public.execute_trade_quote(:'q_id'::uuid), :'e1'::uuid, 'executing a quote twice returns the same entry');
select tests.act_super();
select tests.eq(tests.balance(1), 500000 - :'q_net_ugx'::bigint, 'the buyer paid the quoted amount, not the new price, and only once');
select tests.eq(public._holding_grams(tests.uid(1), :'hub'::uuid, :'maize'::uuid), 20000::bigint, 'the buyer now holds 20 kg');
select tests.eq((select sum(grams)::bigint from public.lot_balances), :'stock_before'::bigint, 'buying moves stock between owners without creating or losing any');
select tests.ok(tests.ledger_balanced(), 'ledger balances after the buy');

-- An expired quote is refused.
select tests.act_as(1);
select * from public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 10000) \gset x_
select tests.act_super();
update public.trade_quotes set expires_at = now() - interval '1 minute' where id = :'x_id'::uuid;
select tests.act_as(1);
select tests.raises(format($$select public.execute_trade_quote(%L::uuid)$$, :'x_id'),
  '%expired%', 'an expired quote cannot be executed');
select tests.act_super();
select tests.eq(public._holding_grams(tests.uid(1), :'hub'::uuid, :'maize'::uuid), 20000::bigint, 'the expired quote bought nothing');

-- Nobody can use another investor's quote.
select tests.act_as(2);
select tests.raises(format($$select public.execute_trade_quote(%L::uuid)$$, :'q_id'),
  '%', 'an investor cannot execute someone else''s quote');
select tests.act_super();

-- A sell back to Luba.
select tests.balance(1) as before_sell \gset
select tests.act_as(1);
select * from public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 5000) \gset s_
select public.execute_trade_quote(:'s_id'::uuid);
select tests.act_super();
select tests.eq(tests.balance(1), :'before_sell'::bigint + :'s_net_ugx'::bigint, 'the seller receives the quoted proceeds');
select tests.eq(public._holding_grams(tests.uid(1), :'hub'::uuid, :'maize'::uuid), 15000::bigint, 'the seller now holds 15 kg');
select tests.eq((select sum(grams)::bigint from public.lot_balances), :'stock_before'::bigint, 'selling back also keeps total stock the same');
select tests.ok(tests.ledger_balanced(), 'ledger balances after the sale');

-- Quotes refuse what is not held / not in stock up front...
select tests.act_as(1);
select tests.raises(format($$select public.create_trade_quote('sell', %L::uuid, %L::uuid, 50000)$$, :'maize', :'hub'),
  '%do not hold that much%', 'a quote to sell more than is held is refused');
select tests.raises(format($$select public.create_trade_quote('buy', %L::uuid, %L::uuid, 200000)$$, :'maize', :'hub'),
  '%Not enough stock%', 'a quote to buy more than the hub has is refused');

-- ...and execution re-checks, so two quotes cannot spend the same kilograms twice.
select * from public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 12000) \gset a_
select * from public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 12000) \gset b_
select public.execute_trade_quote(:'a_id'::uuid);
select tests.raises(format($$select public.execute_trade_quote(%L::uuid)$$, :'b_id'),
  '%no longer hold that much%', 'a second sell quote cannot spend kilograms already sold');
select * from public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000) \gset c_
select * from public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 50000) \gset d_
select public.execute_trade_quote(:'c_id'::uuid);
select tests.raises(format($$select public.execute_trade_quote(%L::uuid)$$, :'d_id'),
  '%Not enough stock%', 'a second buy quote cannot take stock that is already gone');
select tests.act_super();
select tests.eq((select count(*) from public.lot_balances where grams < 0), 0::bigint, 'no stock bucket is ever negative');
select tests.eq((select sum(grams)::bigint from public.lot_balances), :'stock_before'::bigint, 'stock is unchanged in total after all of that');
select tests.ok(tests.ledger_balanced(), 'ledger balances at the end');

rollback;
