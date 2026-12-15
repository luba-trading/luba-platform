-- Scheduling: the jobs that make notifications, price alerts and storage work actually
-- run exist, are idempotent to re-apply, and the dispatcher refuses to pretend it is
-- scheduled when its secrets are missing.
begin;

-- 1. The database-only jobs are scheduled with the agreed cadence.
select tests.ok(exists (select 1 from cron.job where jobname = 'luba-price-window-alert' and schedule = '*/5 * * * *'),
  'price-window alert runs every 5 minutes');
select tests.ok(exists (select 1 from cron.job where jobname = 'luba-storage-loss' and schedule = '10 21 * * *'),
  'storage loss runs daily at 21:10 UTC (00:10 Kampala)');
select tests.ok(exists (select 1 from cron.job where jobname = 'luba-storage-charges'),
  'storage charges are scheduled');

-- 2. The commands call the SQL, not a URL, so no secret is needed to run them.
select tests.ok((select command from cron.job where jobname = 'luba-storage-loss') ilike '%post_daily_storage_loss%',
  'the storage-loss job calls the function directly');
select tests.ok((select command from cron.job where jobname = 'luba-price-window-alert') ilike '%check_price_publication%',
  'the price alert job calls the function directly');

-- 3. Without Vault secrets the dispatcher is deliberately not scheduled, and
--    asking for it by hand says what is missing instead of failing silently.
select tests.ok(not exists (select 1 from cron.job where jobname = 'luba-dispatch-notifications'),
  'the dispatcher is not scheduled before its secrets exist');
select tests.raises('select public.schedule_notification_dispatch()',
  '%Vault secrets%', 'and scheduling it without secrets explains what to do');

-- 4. Re-applying the schedule does not duplicate jobs.
select cron.schedule('luba-storage-loss', '10 21 * * *', $$ select public.post_daily_storage_loss(); $$);
select tests.eq((select count(*) from cron.job where jobname = 'luba-storage-loss')::bigint, 1::bigint,
  'a job can be re-applied without duplicating it');

-- 5. The stuck-message view is readable and only shows real problems.
select tests.eq((select count(*) from public.notification_outbox_problems)::bigint, 0::bigint,
  'a fresh outbox has no stuck messages');

-- 6. Expiry of buy-back matches and listings is scheduled.
select tests.ok((select command from cron.job where jobname = 'luba-buyback-expiry') ilike '%expire_buyback_matches%',
  'buy-back expiry is scheduled');
select tests.ok((select command from cron.job where jobname = 'luba-listing-expiry') ilike '%expire_listings%',
  'listing expiry is scheduled');

rollback;
