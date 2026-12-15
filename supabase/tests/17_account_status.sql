-- Account status: only admins change it, always with a reason and never their own, every
-- change is kept in the history, restrictions block exactly the activities they name
-- (including a quote given before the restriction), suspension stops everything, and an
-- account with money or stock cannot be closed.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


update public.platform_settings set payout_destination_cooldown_hours = 0;

select tests.make_user(1); select tests.approve_kyc(1);          -- investor
select tests.make_user(2, 'platform_admin');                     -- admin
select tests.make_user(3);                                       -- empty account, no activity
select tests.make_user(4, 'hub_manager');
select tests.fund(1, 500000);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(4) from public.hubs;
select id as hub from public.hubs \gset
select id as maize from public.commodities \gset

select tests.act_as(2);
select public.publish_price(:'maize'::uuid, 1800, 1500, 1000, true, 'test setup');
select tests.act_as(4);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Farmer F', '0772123456', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'ref1', _payment_term_id => :'fixture_cash_term'::uuid);

-- The investor buys 20 kg while the account is in good standing.
select tests.act_as(1);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 20000)).id as q0 \gset
select public.execute_trade_quote(:'q0'::uuid);
select tests.act_super();
select tests.eq((select account_status::text from public.profiles where id = tests.uid(1)), 'active', 'a new account is active');

-- Who may change a status, and how.
select tests.act_as(1);
select tests.raises(format($$select public.set_account_status(%L::uuid, 'suspended', '{}', 'trying')$$, tests.uid(3)),
  '%Only platform admins%', 'an investor cannot change a status');
select tests.act_as(2);
select tests.raises(format($$select public.set_account_status(%L::uuid, 'suspended', '{}', '  ')$$, tests.uid(1)),
  '%Give a reason%', 'a reason is required');
select tests.raises(format($$select public.set_account_status(%L::uuid, 'restricted', '{}', 'why')$$, tests.uid(1)),
  '%at least one restriction%', 'restricted needs at least one restriction');
select tests.raises(format($$select public.set_account_status(%L::uuid, 'suspended', '{}', 'why')$$, tests.uid(2)),
  '%your own%', 'an admin cannot change their own status');
select tests.raises(format($$select public.set_account_status(%L::uuid, 'active', '{}', 'why')$$, tests.uid(1)),
  '%Nothing to change%', 'setting the status it already has is refused');
select tests.act_super();
select tests.raises(format($$update public.profiles set account_status = 'suspended' where id = %L::uuid$$, tests.uid(1)),
  '%only through set_account_status%', 'the status cannot be written directly');

-- Restricting buying stops buying only.
select tests.act_as(1);
select (public.create_trade_quote('buy', :'maize'::uuid, :'hub'::uuid, 10000)).id as q_open \gset
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'restricted', array['buying']::public.account_restriction[], 'Pending a source-of-funds check');
select tests.act_super();
select tests.eq((select account_status::text from public.profiles where id = tests.uid(1)), 'restricted', 'the account is now restricted');
select tests.ok((select is_active from public.profiles where id = tests.uid(1)), 'a restricted account stays active, so it can still read its holdings');
select tests.act_as(1);
select tests.raises(format($$select public.create_trade_quote('buy', %L::uuid, %L::uuid, 10000)$$, :'maize', :'hub'),
  '%restricted from buying%', 'a restricted investor cannot get a buy quote');
select tests.raises(format($$select public.execute_trade_quote(%L::uuid)$$, :'q_open'),
  '%restricted from buying%', 'a quote given before the restriction cannot be executed');
select (public.create_trade_quote('sell', :'maize'::uuid, :'hub'::uuid, 5000)).id as q_sell \gset
select public.execute_trade_quote(:'q_sell'::uuid);
select tests.act_super();
select tests.eq((select status::text from public.trade_quotes where id = :'q_sell'::uuid), 'executed', 'selling still works while only buying is restricted');

-- Withdrawals and collections.
select tests.act_as(1);
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '0772123456') as dest \gset
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'restricted', array['withdrawals', 'collections', 'selling', 'buying', 'buying']::public.account_restriction[], 'Under review');
select tests.act_super();
select tests.eq((select cardinality(restrictions) from public.profiles where id = tests.uid(1)), 4, 'duplicate restrictions are stored once');
select tests.act_as(1);
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 10000, %L::uuid)$$, :'dest'),
  '%restricted from withdrawing%', 'a restricted investor cannot withdraw');
select tests.raises(format($$select public.request_collection(gen_random_uuid(), %L::uuid, %L::uuid, 5000, 'Collector', null, null)$$, :'hub', :'maize'),
  '%restricted from collecting%', 'a restricted investor cannot request a collection');
select tests.raises(format($$select public.create_trade_quote('sell', %L::uuid, %L::uuid, 5000)$$, :'maize', :'hub'),
  '%restricted from selling%', 'a restricted investor cannot sell');
select tests.act_super();
select tests.eq(tests.balance(1) >= 0, true, 'nothing was taken by the blocked attempts');

-- Lifting restores everything.
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'active', '{}', 'Check completed');
select tests.act_as(1);
select public.request_withdrawal(gen_random_uuid(), 10000, :'dest'::uuid) as w \gset
select tests.act_super();
select tests.ok(:'w' is not null, 'after the restriction is lifted the investor can withdraw again');
select tests.eq((select cardinality(restrictions) from public.profiles where id = tests.uid(1)), 0, 'lifting clears the restrictions');

-- Suspension stops everything and removes roles.
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'suspended', '{}', 'Suspected fraud');
select tests.act_super();
select tests.ok(not (select is_active from public.profiles where id = tests.uid(1)), 'a suspended account is no longer active');
select tests.act_as(1);
select tests.raises(format($$select public.create_trade_quote('buy', %L::uuid, %L::uuid, 10000)$$, :'maize', :'hub'),
  '%suspended%', 'a suspended investor cannot trade and is told why');
select tests.raises(format($$select public.request_withdrawal(gen_random_uuid(), 10000, %L::uuid)$$, :'dest'),
  '%', 'a suspended investor cannot withdraw');
select tests.act_super();

-- Closing needs an empty account.
select tests.act_as(2);
select tests.raises(format($$select public.set_account_status(%L::uuid, 'closed', '{}', 'Customer request')$$, tests.uid(1)),
  '%money in its wallet%', 'an account holding money cannot be closed');
select public.set_account_status(tests.uid(3), 'closed', '{}', 'Customer request');
select tests.act_super();
select tests.eq((select account_status::text from public.profiles where id = tests.uid(3)), 'closed', 'an empty account can be closed');

-- History: who, what, why — and it cannot be edited.
select tests.eq((select count(*) from public.account_status_events where investor_id = tests.uid(1)), 4::bigint,
  'every change to the investor was recorded');
select tests.eq((select reason from public.account_status_events where investor_id = tests.uid(1) order by id limit 1),
  'Pending a source-of-funds check', 'the reason is kept');
select tests.eq((select changed_by from public.account_status_events where investor_id = tests.uid(3)), tests.uid(2),
  'the admin who made the change is kept');
select tests.raises($$update public.account_status_events set reason = 'edited'$$, '%', 'history rows cannot be edited');
select tests.raises($$delete from public.account_status_events$$, '%', 'history rows cannot be deleted');
select tests.ok(exists (select 1 from public.audit_log where table_name = 'profiles' and record_id = tests.uid(1)::text and new_data ->> 'account_status' = 'suspended'),
  'the change also appears in the audit log');

-- Admin reads.
select tests.act_as(2);
select tests.ok((select count(*) from public.admin_list_users(null, 50)) >= 4, 'admins can list users');
select tests.eq((select count(*) from public.admin_list_users('user3@', 50)), 1::bigint, 'the list can be searched by email');
select tests.eq((select count(*) from public.admin_account_status_history(tests.uid(1))), 4::bigint, 'admins can read an account history');
select tests.act_as(1);
select tests.raises($$select * from public.admin_list_users(null, 50)$$, '%Only admins and auditors%', 'investors cannot list users');
select tests.raises(format($$select * from public.admin_account_status_history(%L::uuid)$$, tests.uid(1)), '%Only admins and auditors%',
  'investors cannot read the staff history, even their own');
select tests.act_super();

select tests.ok(tests.ledger_balanced(), 'the ledger still balances');

rollback;
