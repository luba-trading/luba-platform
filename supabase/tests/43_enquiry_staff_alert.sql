-- Staff are emailed when an enquiry arrives; only when it is really stored; and not in a flood.
begin;
select tests.make_user(1);                      -- investor
select tests.make_user(2, 'platform_admin');    -- admin with an email
select tests.make_user(3, 'platform_admin');    -- admin who is switched off
select tests.make_user(4, 'platform_admin');    -- admin with no email address
select tests.make_user(5, 'platform_admin');    -- admin with an email and a phone

-- Account activity only changes through set_account_status(); tests set the flag its guard looks for.
select set_config('luba.account_write', 'on', true);
update public.profiles set is_active = false where id = tests.uid(3);
update public.profiles set email = null where id = tests.uid(4);
update public.profiles set phone = '+256700000005' where id = tests.uid(5);

-- ---- A stored enquiry alerts each active admin who has an email --------------------------
set local role anon;
select public.submit_contact_enquiry('Amina Nakato', 'amina@example.com', '0772 123456', 'bulk_buyer',
  'I want to buy 5 tonnes of maize every month.');
select tests.act_super();

select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 2,
  'two admins are alerted: the active ones that have an email');
select tests.eq((select array_agg(recipient_id order by recipient_id) from public.notification_outbox where template = 'enquiry_received'),
  array[tests.uid(2), tests.uid(5)], 'the alert goes to admins 2 and 5');
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received' and channel <> 'email')::int, 0,
  'staff are emailed, never texted, even an admin who has a phone');
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received' and recipient_id in (tests.uid(1), tests.uid(3), tests.uid(4)))::int, 0,
  'an investor, an inactive admin and an admin with no email are not alerted');
select tests.eq((select to_address from public.notification_outbox where template = 'enquiry_received' and recipient_id = tests.uid(2)),
  'user2@test.local', 'it goes to the admin''s own address');
select tests.eq((select payload ->> 'name' from public.notification_outbox where template = 'enquiry_received' and recipient_id = tests.uid(2)),
  'Amina Nakato', 'the alert names the sender');
select tests.eq((select payload ->> 'topic' from public.notification_outbox where template = 'enquiry_received' and recipient_id = tests.uid(2)),
  'bulk_buyer', 'and the topic');
select tests.ok((select not (payload::text like '%amina@example.com%' or payload::text like '%0772%')
                   from public.notification_outbox where template = 'enquiry_received' and recipient_id = tests.uid(2)),
  'the alert carries no contact details');
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received' and status = 'pending')::int, 2,
  'the alerts are queued for the dispatcher');
select tests.eq((select count(distinct idempotency_key) from public.notification_outbox where template = 'enquiry_received')::int, 2,
  'each alert has its own key');

-- The alert and the enquiry are one transaction: the alert points back at nothing but the admin.
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received' and enquiry_id is not null)::int, 0,
  'an alert is addressed to the admin, not to the enquirer');

-- ---- The preview is capped ------------------------------------------------------------------
set local role anon;
select public.submit_contact_enquiry('Long Writer', 'long@example.com', null, 'other', repeat('word ', 300));
select tests.act_super();
select tests.eq((select max(char_length(payload ->> 'preview')) from public.notification_outbox where template = 'enquiry_received'), 200,
  'only the first 200 characters of the message are sent to staff');

-- ---- Nothing is sent for what is not stored -------------------------------------------------------
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 4,
  'two enquiries so far, two alerts each');
set local role anon;
select public.submit_contact_enquiry('Bot', 'bot@example.com', null, 'other', 'Buy cheap watches now, click here', 'http://spam.example');
select tests.raises($$select public.submit_contact_enquiry('', 'a@b.co', null, 'other', 'A long enough message')$$, '%enter your name%', 'an invalid enquiry is refused');
select tests.raises($$select public.submit_contact_enquiry('X', 'a@b.co', null, 'other', 'short')$$, '%at least 10%', 'a too-short one is refused');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 4,
  'a trapped bot, and invalid enquiries, alert nobody');

-- Rate-limited: three from one email an hour.
set local role anon;
select public.submit_contact_enquiry('Rate', 'rate@example.com', null, 'other', 'First message here ok');
select public.submit_contact_enquiry('Rate', 'rate@example.com', null, 'other', 'Second message here ok');
select public.submit_contact_enquiry('Rate', 'rate@example.com', null, 'other', 'Third message here ok');
select tests.raises($$select public.submit_contact_enquiry('Rate', 'rate@example.com', null, 'other', 'Fourth message here ok')$$,
  '%receiving a lot of messages%', 'the fourth from one email is refused');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 10,
  'the refused one alerted nobody (5 stored enquiries x 2 admins)');

-- ---- A flood does not become a flood of email ------------------------------------------------------
-- 5 stored so far. Bring the last hour to 20, then send the 21st and the 22nd.
insert into public.contact_enquiries (name, email, topic, message)
select 'Filler ' || g, 'filler' || g || '@example.com', 'other', 'Filler message number ' || g
  from generate_series(1, 15) g;
select tests.eq((select count(*) from public.contact_enquiries where created_at > now() - interval '1 hour')::int, 20, 'twenty enquiries in the hour');

set local role anon;
select public.submit_contact_enquiry('Twenty-first', 'late1@example.com', null, 'other', 'Message number twenty one');
select tests.act_super();
select tests.eq((select count(*) from public.contact_enquiries where email = 'late1@example.com')::int, 1, 'the 21st enquiry is stored');
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 10,
  'but it sends no alert, past the 20 an hour');
select tests.act_as(2);
select tests.ok(public.count_new_contact_enquiries() >= 21, 'the badge still counts it');
select tests.act_super();

-- An hour later the alerts resume.
update public.contact_enquiries set created_at = now() - interval '2 hours';
set local role anon;
select public.submit_contact_enquiry('Next Hour', 'later@example.com', null, 'other', 'A message in a new hour');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 12,
  'a new hour sends alerts again');

-- ---- With nobody to tell, the enquiry is still stored --------------------------------------------------
update public.profiles set is_active = false where id in (tests.uid(2), tests.uid(5));
set local role anon;
select public.submit_contact_enquiry('Nobody Home', 'nobody@example.com', null, 'other', 'No admin is active right now');
select tests.act_super();
select tests.eq((select count(*) from public.contact_enquiries where email = 'nobody@example.com')::int, 1, 'an enquiry is stored even when there is no admin to email');
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_received')::int, 12, 'and nothing is queued');

-- The visitor still cannot call anything but the submit function.
set local role anon;
select tests.raises($$select count(*) from public.notification_outbox$$, '%permission denied%', 'anon still cannot read the outbox');
select tests.act_super();

rollback;
