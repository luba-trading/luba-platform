-- Crashed workers cannot exceed the retry limit; uncertain delivery is visible.
begin;
select tests.make_user(1);
select tests.make_user(2, 'platform_admin');
update public.platform_settings set notification_max_attempts = 2;
insert into public.notification_outbox(recipient_id, channel, to_address, template, idempotency_key, status, attempts, claimed_at, next_attempt_at)
values
  (tests.uid(1), 'email', 'test@sample.invalid', 'test_event', 'exhausted-stale', 'sending', 2, now()-interval '11 minutes', now()),
  (tests.uid(1), 'email', 'test@sample.invalid', 'test_event', 'retry-stale', 'sending', 1, now()-interval '11 minutes', now()),
  (tests.uid(1), 'email', 'test@sample.invalid', 'test_event', 'fresh-sending', 'sending', 2, now()-interval '1 minute', now()),
  (tests.uid(1), 'email', 'test@sample.invalid', 'test_event', 'exhausted-pending', 'pending', 2, null, now()+interval '1 hour'),
  (tests.uid(1), 'email', 'test@sample.invalid', 'test_event', 'retry-pending', 'pending', 1, null, now()-interval '1 minute');
select tests.eq((select count(*)::int from public.claim_notifications(100)), 2, 'only two rows below the limit are claimed');
select tests.eq((select status::text from public.notification_outbox where idempotency_key='exhausted-stale'), 'failed', 'an exhausted stale claim is failed');
select tests.ok((select last_error like '%status unknown%' from public.notification_outbox where idempotency_key='exhausted-stale'), 'a stale final attempt is marked delivery-unknown');
select tests.eq((select attempts from public.notification_outbox where idempotency_key='exhausted-stale'), 2, 'the stale final attempt is not incremented');
select tests.eq((select status::text from public.notification_outbox where idempotency_key='exhausted-pending'), 'failed', 'an exhausted pending retry is failed');
select tests.eq((select attempts from public.notification_outbox where idempotency_key='retry-stale'), 2, 'a stale claim below limit is reclaimed once');
select tests.eq((select status::text from public.notification_outbox where idempotency_key='fresh-sending'), 'sending', 'a non-stale in-flight final attempt is not interrupted');
select tests.eq((select count(*)::int from public.claim_notifications(100)), 0, 'newly claimed work is not immediately claimed again');

select tests.act_as(1);
select tests.raises($$select * from public.list_notification_problems()$$, '%Only platform admins%', 'investors cannot view notification problems');
select tests.act_as(2);
select tests.eq((select count(*)::int from public.list_notification_problems()), 2, 'admin sees failed notifications');
select tests.ok(exists(select 1 from public.list_notification_problems() where last_error like '%status unknown%'), 'admin sees uncertain delivery warning');
select tests.act_super();
rollback;
