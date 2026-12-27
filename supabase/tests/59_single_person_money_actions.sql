-- Signed-in users cannot call the actions that skip the second approval.
begin;
select tests.eq((select bool_or(has_function_privilege('authenticated', oid, 'execute'))
  from pg_proc where pronamespace = 'public'::regnamespace and proname = 'record_consignment_advance'), false, 'record_consignment_advance is closed');
select tests.eq((select bool_or(has_function_privilege('authenticated', oid, 'execute'))
  from pg_proc where pronamespace = 'public'::regnamespace and proname = 'record_outright_credit'), false, 'record_outright_credit is closed');
select tests.eq((select bool_or(has_function_privilege('authenticated', oid, 'execute'))
  from pg_proc where pronamespace = 'public'::regnamespace and proname = 'pay_farmer_obligation'), false, 'pay_farmer_obligation is closed');
select tests.eq((select bool_or(has_function_privilege('authenticated', oid, 'execute'))
  from pg_proc where pronamespace = 'public'::regnamespace and proname = 'recover_consignment_advance'), false, 'recover_consignment_advance is closed');
select tests.eq((select bool_or(has_function_privilege('authenticated', oid, 'execute'))
  from pg_proc where pronamespace = 'public'::regnamespace and proname = 'post_exceptional_loss'), false, 'post_exceptional_loss is closed');
rollback;
