-- What the Data API roles can touch, pinned.
--
-- The stub grants nothing by default (matching Supabase), so the other test
-- files already prove the app can read what it needs. This file guards the other
-- direction: that nobody ends up with more than they should. It fails if a later
-- migration, or a project-wide default, hands `anon` anything, lets a client
-- write to a table that only functions should write to, or re-opens TRUNCATE.
begin;

-- anon: nothing at all.
select tests.eq(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind in ('r', 'v', 'm', 'p')
      and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
        or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE')))::int,
  0, 'anon has no privilege on any table or view');

-- authenticated: no TRUNCATE, REFERENCES or TRIGGER anywhere.
select tests.eq(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind in ('r', 'v', 'm', 'p')
      and (has_table_privilege('authenticated', c.oid, 'TRUNCATE')
        or has_table_privilege('authenticated', c.oid, 'REFERENCES')
        or has_table_privilege('authenticated', c.oid, 'TRIGGER')))::int,
  0, 'signed-in users have no TRUNCATE, REFERENCES or TRIGGER on anything');

-- authenticated: views are read-only.
select tests.eq(
  (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind in ('v', 'm')
      and (has_table_privilege('authenticated', c.oid, 'INSERT')
        or has_table_privilege('authenticated', c.oid, 'UPDATE')
        or has_table_privilege('authenticated', c.oid, 'DELETE')))::int,
  0, 'signed-in users cannot write through any view');

-- authenticated: the only tables it may write to directly.
select tests.eq(
  (select array_agg(c.relname::text order by c.relname) from pg_class c
     join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
    where c.relkind in ('r', 'p')
      and (has_table_privilege('authenticated', c.oid, 'INSERT')
        or has_table_privilege('authenticated', c.oid, 'UPDATE')
        or has_table_privilege('authenticated', c.oid, 'DELETE'))),
  array['commodities', 'hub_managers', 'hubs'],
  'signed-in users can write directly only to commodities, hubs and hub_managers');

-- Money and stock are written by functions only.
select tests.eq(
  (select count(*) from unnest(array['journal_entries', 'journal_lines', 'money_accounts', 'lot_movements',
      'stock_lots', 'user_roles', 'profiles', 'platform_settings', 'audit_log', 'commodity_prices',
      'withdrawal_requests', 'trade_quotes']) t
    where has_table_privilege('authenticated', ('public.' || t)::regclass, 'INSERT')
       or has_table_privilege('authenticated', ('public.' || t)::regclass, 'UPDATE')
       or has_table_privilege('authenticated', ('public.' || t)::regclass, 'DELETE'))::int,
  0, 'ledgers, roles, profiles, settings and prices cannot be written by a client');

-- The app reads these directly; each must be readable by a signed-in user.
select tests.eq(
  (select count(*) from unnest(array['hubs', 'commodities', 'current_prices', 'holding_balances', 'user_roles',
      'profiles', 'platform_settings', 'withdrawal_requests', 'kyc_submissions', 'collection_requests',
      'bank_deposit_requests', 'payout_destinations', 'money_accounts', 'journal_lines', 'hub_managers',
      'commodity_prices']) t
    where not has_table_privilege('authenticated', ('public.' || t)::regclass, 'SELECT'))::int,
  0, 'every table or view the app reads directly is readable by a signed-in user');

-- And the case that was reported: a signed-in admin can see their own role.
select tests.make_user(1, 'platform_admin');
select tests.act_as(1);
select tests.eq((select count(*) from public.user_roles where user_id = auth.uid() and role = 'platform_admin')::int,
  1, 'a platform admin can read their own platform_admin role');
select tests.eq((select count(*) from public.current_prices)::int >= 0, true, 'current_prices can be queried');
select tests.act_super();

rollback;
