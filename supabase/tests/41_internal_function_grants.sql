-- Internal helpers are not reachable from the Data API.
--
-- Convention: a SECURITY DEFINER function whose name starts with an underscore
-- is an internal helper that other functions call. It must never be executable
-- by `anon` or `authenticated`, because every function in `public` is also an
-- RPC endpoint. This fails the day a new helper is added without its revoke.
-- (Trigger functions cannot be called as RPC and are not counted. The two
-- non-definer date helpers, _statement_month_start/_end, are harmless and out
-- of scope.)
begin;

select tests.eq(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    where p.proname like '\_%' and p.prosecdef
      and pg_get_function_result(p.oid) <> 'trigger'
      and (has_function_privilege('anon', p.oid, 'execute')
        or has_function_privilege('authenticated', p.oid, 'execute')))::int,
  0, 'no underscore-prefixed SECURITY DEFINER helper is executable by anon or signed-in users');

-- The one that was exposed, named so a regression points straight at it.
select tests.eq(
  (has_function_privilege('anon', 'public._allocate_commercial_sale(uuid)', 'execute')
    or has_function_privilege('authenticated', 'public._allocate_commercial_sale(uuid)', 'execute')),
  false, 'commercial sale stock allocation can only run from inside the fulfil functions');

-- And the callers still work: they run as the owner, not as the caller.
select tests.eq(
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
    where p.proname in ('fulfil_bulk_offer', 'record_manual_commercial_sale', 'request_hub_transfer',
                        'dispatch_hub_transfer', 'receive_hub_transfer', 'cancel_hub_transfer',
                        'request_staff_invite', 'revoke_staff_invite')
      and p.prosecdef)::int,
  8, 'every function that calls the revoked helpers is SECURITY DEFINER');

rollback;
