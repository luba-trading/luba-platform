-- Notifications outbox: events queue messages in the same transaction, repeated events
-- never queue twice, the dispatcher can claim, retry and give up cleanly, and no client
-- can read or write other people's messages.
begin;

update public.platform_settings set payout_destination_cooldown_hours = 0;

select tests.make_user(1); select tests.approve_kyc(1);          -- investor with phone + email
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'platform_admin');
select tests.make_user(4);                                       -- second investor (email only)
update public.profiles set phone = '256772000001' where id = tests.uid(1);
select tests.fund(1, 500000);

-- Enqueue: one row per channel the person has, nothing for missing addresses.
select tests.eq(public.enqueue_notification(tests.uid(1), 'test_event', '{"a":1}', 'k1'), 2,
  'a person with phone and email gets an SMS and an email');
select tests.eq(public.enqueue_notification(tests.uid(4), 'test_event', '{}', 'k2'), 1,
  'a person with only an email gets one message');
select tests.eq(public.enqueue_notification(tests.uid(1), 'test_event', '{"a":1}', 'k1'), 0,
  'the same event key queues nothing the second time');
select tests.eq(public.enqueue_notification(gen_random_uuid(), 'test_event', '{}', 'k3'), 0,
  'an unknown recipient queues nothing');
select tests.eq((select count(*) from public.notification_outbox)::int, 3, 'three rows queued in total');

-- A withdrawal only notifies once it reaches an outcome, and only once.
select tests.act_as(1);
select public.add_payout_destination(gen_random_uuid(), 'mobile_money', 'MTN', '0772123456') as dest \gset
select public.request_withdrawal(gen_random_uuid(), 100000, :'dest'::uuid) as w1 \gset
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template like 'withdrawal_%')::int, 0,
  'requesting a withdrawal sends nothing yet');
select tests.act_as(2); select public.review_withdrawal(:'w1'::uuid, true); select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template like 'withdrawal_%')::int, 0,
  'approving a withdrawal sends nothing yet');
select tests.act_as(3); select public.complete_withdrawal(:'w1'::uuid, true, 'MTN-REF-1'); select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'withdrawal_paid')::int, 2,
  'a paid withdrawal queues an SMS and an email');
select tests.eq((select payload->>'amount_ugx' from public.notification_outbox
                  where template = 'withdrawal_paid' and channel = 'sms'), '100000',
  'the message carries the amount and nothing else');
select tests.ok(tests.ledger_balanced(), 'the ledger still balances');

-- Dispatcher: claim, send, retry with backoff, give up.
select tests.eq((select count(*) from public.claim_notifications(100))::int, 5, 'all five due rows are claimed');
select tests.eq((select count(*) from public.claim_notifications(100))::int, 0, 'claimed rows are not handed out twice');
select tests.eq((select count(*) from public.notification_outbox where status = 'sending' and attempts = 1)::int, 5,
  'claiming marks rows as sending and counts the attempt');

select id as sent_id from public.notification_outbox where idempotency_key = 'k2:email' \gset
select public.mark_notification_sent(:'sent_id'::uuid, 'provider-ref-1');
select tests.eq((select status::text from public.notification_outbox where id = :'sent_id'::uuid), 'sent', 'a sent row is marked sent');
select tests.eq((select provider_reference from public.notification_outbox where id = :'sent_id'::uuid), 'provider-ref-1',
  'the provider reference is kept');

select id as retry_id from public.notification_outbox where idempotency_key = 'k1:sms' \gset
select public.mark_notification_failed(:'retry_id'::uuid, 'provider down');
select tests.eq((select status::text from public.notification_outbox where id = :'retry_id'::uuid), 'pending',
  'a first failure goes back to pending');
select tests.ok((select next_attempt_at > now() from public.notification_outbox where id = :'retry_id'::uuid),
  'the retry waits (backoff)');
select tests.eq((select count(*) from public.claim_notifications(100) where id = :'retry_id'::uuid)::int, 0,
  'a row waiting for its retry time is not claimed early');

update public.platform_settings set notification_max_attempts = 1;
update public.notification_outbox set attempts = 1, status = 'sending' where id = :'retry_id'::uuid;
select public.mark_notification_failed(:'retry_id'::uuid, 'still down');
select tests.eq((select status::text from public.notification_outbox where id = :'retry_id'::uuid), 'failed',
  'after the attempt limit the row stays failed for a person to look at');

select tests.eq((select count(*) from public.claim_notifications(100) where status = 'sent')::int, 0, 'sent rows are never re-claimed');

-- Access: investors cannot read the log or call the internals; admins can read it.
select tests.act_as(1);
select tests.eq((select count(*) from public.notification_outbox)::int, 0, 'an investor sees no outbox rows');
select tests.raises(format($$insert into public.notification_outbox (recipient_id, channel, to_address, template, idempotency_key)
                      values (%L::uuid, 'sms', 'x', 'x', 'x')$$, tests.uid(1)), '%permission denied%', 'a client cannot write the outbox');
select tests.raises($$select public.enqueue_notification(gen_random_uuid(), 'x', '{}', 'x')$$, '%permission denied%',
  'a client cannot call enqueue_notification');
select tests.raises($$select * from public.claim_notifications(5)$$, '%permission denied%',
  'a client cannot claim notifications');
select tests.act_super();
select tests.act_as(2);
select tests.ok((select count(*) from public.notification_outbox) > 0, 'an admin can read the dispatch log');
select tests.act_super();

rollback;
