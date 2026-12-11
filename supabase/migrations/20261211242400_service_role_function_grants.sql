-- The four functions the Edge Functions call, granted to service_role by name.
--
-- Each of these was revoked from public, anon and authenticated, which is right:
-- no client should run them. What kept them callable by the Edge Functions was
-- Supabase's old default, which also granted EXECUTE on every new function to
-- service_role. That default is gone (see 20261211242300), so without this the
-- notification dispatcher and the price-window check fail with "permission
-- denied for function" the first time they run.
--
--   dispatch-notifications   claim_notifications, mark_notification_sent,
--                            mark_notification_failed
--   check-price-windows      check_price_publication
--
-- Deliberately not granted: enqueue_notification, which only other SECURITY
-- DEFINER functions call (they run as the owner), and the pg_cron jobs, which
-- run as postgres.

grant execute on function
  public.claim_notifications(integer),
  public.mark_notification_sent(uuid, text),
  public.mark_notification_failed(uuid, text),
  public.check_price_publication(timestamptz)
to service_role;
