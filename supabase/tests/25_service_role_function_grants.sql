-- The Edge Functions run as service_role, and only they may run these.
begin;

select tests.eq(
  (select count(*) from unnest(array[
      'public.claim_notifications(integer)', 'public.mark_notification_sent(uuid, text)',
      'public.mark_notification_failed(uuid, text)', 'public.check_price_publication(timestamptz)',
      'public.confirm_momo_deposit(uuid, bigint, text, text)', 'public.post_storage_charges(date)',
      'public.post_daily_storage_loss(date)']) f
    where not has_function_privilege('service_role', f::regprocedure, 'execute'))::int,
  0, 'service_role can run every function the Edge Functions and payment callbacks call');

-- And nobody else can, signed in or not.
select tests.eq(
  (select count(*) from unnest(array[
      'public.claim_notifications(integer)', 'public.mark_notification_sent(uuid, text)',
      'public.mark_notification_failed(uuid, text)', 'public.check_price_publication(timestamptz)',
      'public.enqueue_notification(uuid, text, jsonb, text)',
      'public.confirm_momo_deposit(uuid, bigint, text, text)']) f
    where has_function_privilege('anon', f::regprocedure, 'execute')
       or has_function_privilege('authenticated', f::regprocedure, 'execute'))::int,
  0, 'neither anon nor signed-in users can run the service-only functions');

rollback;
