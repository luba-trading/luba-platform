-- =====================================================================
-- Scheduled work: notifications, price alerts, storage loss and charges
-- =====================================================================
-- Until now nothing ran on a schedule. `dispatch-notifications` and
-- `check-price-windows` are written to be called every minute / five minutes,
-- but no schedule existed anywhere in the repo, so on a fresh deploy no
-- notification would ever send and a closed price window would never be
-- noticed.
--
-- Split by what actually needs the network:
--
--   * Price alerts, storage loss and storage charges are pure database work,
--     so pg_cron calls the SQL functions directly. No HTTP, no secrets, and
--     they work on any Supabase project with the pg_cron extension enabled.
--   * Sending a message needs the SMS / email provider, which lives in the
--     Edge Function, so that one job posts to the function over HTTP. It
--     needs two secrets in Vault: `luba_project_url` and `luba_service_role_key`.
--     Until they exist the job is not scheduled and says so, rather than
--     failing every minute in the cron log.
--
-- Times are UTC. Kampala is UTC+3 all year:
--   00:10 Kampala = 21:10 UTC the day before
--   00:30 Kampala = 21:30 UTC the day before
--
-- Re-running this migration is safe: each job is unscheduled and scheduled
-- again by name.
--
-- NOTE: jobs are removed with cron.unschedule(jobname), never with a direct
-- DELETE on cron.job. The roles used by `supabase db push` and by
-- SECURITY DEFINER functions created from migrations have no write access to
-- cron.job (SQLSTATE 42501), but they can call the cron.* functions.
-- =====================================================================

-- Supabase projects ship both extensions; the block below is tolerated so the
-- migration also applies to a plain PostgreSQL used by the test runner.
do $$
begin
  -- dynamic on purpose: CREATE EXTENSION cannot be a static statement here
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    execute 'create extension if not exists pg_cron';
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    execute 'create extension if not exists pg_net';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 1. Price-window alert: every 5 minutes
-- ---------------------------------------------------------------------
-- Cheap and idempotent: check_price_publication() only queues one alert per
-- admin per slot, so running it often cannot spam anybody.
do $$
begin
  begin
    perform cron.unschedule('luba-price-window-alert');
  exception when others then
    null;  -- job did not exist yet
  end;

  perform cron.schedule(
    'luba-price-window-alert',
    '*/5 * * * *',
    'select public.check_price_publication();'
  );
end $$;

-- ---------------------------------------------------------------------
-- 2. Storage loss: once a day, just after midnight Kampala
-- ---------------------------------------------------------------------
-- Idempotent per (hub, commodity, day): a re-run or an overlapping run posts
-- nothing for a day already posted. See post_daily_storage_loss().
do $$
begin
  begin
    perform cron.unschedule('luba-storage-loss');
  exception when others then
    null;
  end;

  perform cron.schedule(
    'luba-storage-loss',
    '10 21 * * *',
    'select public.post_daily_storage_loss();'
  );
end $$;

-- ---------------------------------------------------------------------
-- 3. Storage charges: once a month, in arrears
-- ---------------------------------------------------------------------
-- Runs daily and bills at most once per month (unique per investor, commodity
-- and month), so a missed day cannot miss a month. It bills the month that
-- just ended, using holdings as they stand at the start of the new month.
do $$
begin
  begin
    perform cron.unschedule('luba-storage-charges');
  exception when others then
    null;
  end;

  perform cron.schedule(
    'luba-storage-charges',
    '30 21 * * *',
    'select public.post_storage_charges();'
  );
end $$;

-- ---------------------------------------------------------------------
-- 4. Notification dispatcher: every minute, over HTTP
-- ---------------------------------------------------------------------
-- Reads the project URL and service key from Vault so no secret is in this
-- file. Not scheduled when they are missing, so the cron log does not fill
-- with failures that only mean "not set up yet".
do $$
declare
  _url   text;
  _key   text;
  _ok    boolean := false;
begin
  begin
    select decrypted_secret into _url from vault.decrypted_secrets where name = 'luba_project_url';
    select decrypted_secret into _key from vault.decrypted_secrets where name = 'luba_service_role_key';
  exception when others then
    _url := null; _key := null;   -- no Vault, or no access to it
  end;

  begin
    perform cron.unschedule('luba-dispatch-notifications');
  exception when others then
    null;  -- job did not exist yet
  end;

  if coalesce(_url, '') <> '' and coalesce(_key, '') <> '' then
    perform cron.schedule(
      'luba-dispatch-notifications',
      '* * * * *',
      format($job$
        select net.http_post(
          url    := %L,
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || %L),
          body   := '{}'::jsonb,
          timeout_milliseconds := 30000
        );
      $job$, rtrim(_url, '/') || '/functions/v1/dispatch-notifications', _key));
    _ok := true;
  end if;

  if _ok then
    raise notice 'Scheduled: notifications (1 min), price alerts (5 min), storage loss (daily), storage charges (monthly).';
  else
    raise notice
      'Scheduled: price alerts, storage loss and storage charges. NOT scheduled: notifications. '
      'Add Vault secrets luba_project_url and luba_service_role_key, then run: '
      'select public.schedule_notification_dispatch();';
  end if;
end $$;

-- Called by hand once the Vault secrets exist (the block above already did it
-- if they did).
create or replace function public.schedule_notification_dispatch()
returns boolean
language plpgsql security definer set search_path = '' as $$
declare _url text; _key text;
begin
  begin
    select decrypted_secret into _url from vault.decrypted_secrets where name = 'luba_project_url';
    select decrypted_secret into _key from vault.decrypted_secrets where name = 'luba_service_role_key';
  exception when others then
    _url := null; _key := null;
  end;
  if coalesce(_url, '') = '' or coalesce(_key, '') = '' then
    raise exception 'Add the Vault secrets luba_project_url and luba_service_role_key first';
  end if;

  begin
    perform cron.unschedule('luba-dispatch-notifications');
  exception when others then
    null;  -- job did not exist yet
  end;

  perform cron.schedule(
    'luba-dispatch-notifications',
    '* * * * *',
    format($job$
      select net.http_post(
        url    := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || %L),
        body   := '{}'::jsonb,
        timeout_milliseconds := 30000
      );
    $job$, rtrim(_url, '/') || '/functions/v1/dispatch-notifications', _key));
  return true;
end;
$$;

revoke execute on function public.schedule_notification_dispatch() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Watch the outbox
-- ---------------------------------------------------------------------
-- A queue nobody looks at is a silent failure. Any notification that has
-- stayed `failed`, or has been pending for more than an hour, is worth a
-- look. The dispatch log screen (reports step) reads this; until then:
--
--   select * from public.notification_outbox_problems;
create or replace view public.notification_outbox_problems
with (security_invoker = true) as
select id, recipient_id, channel, template, status, attempts,
       next_attempt_at, last_error, created_at
from public.notification_outbox
where status = 'failed'
   or (status = 'pending' and next_attempt_at < now() - interval '1 hour')
   or (status = 'sending'  and claimed_at  < now() - interval '30 minutes');

comment on view public.notification_outbox_problems is
  'Notifications that are stuck or gave up: check after any provider change.';