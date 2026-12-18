-- Contact enquiries: visitors can send one, admins can answer it, abuse is bounded.
begin;
select tests.make_user(1);                      -- an ordinary investor
select tests.make_user(2, 'platform_admin');    -- admin

-- ---- A visitor (signed out) can send an enquiry --------------------------------
set local role anon;
select public.submit_contact_enquiry('  Amina Nakato ', 'Amina@Example.com', '0772 123456', 'bulk_buyer',
  'I want to buy 5 tonnes of maize every month.');
select public.submit_contact_enquiry('Phone Only', '', '+256 700 111222', 'farmer_supplier',
  'How do I register my farm with a hub?');
select public.submit_contact_enquiry('Email Only', 'only@example.com', null, 'other',
  'Do you have an office I can visit?');
select tests.act_super();

select tests.eq((select count(*) from public.contact_enquiries)::int, 3, 'three enquiries stored');
select tests.eq((select name from public.contact_enquiries where topic = 'bulk_buyer'), 'Amina Nakato', 'name is trimmed');
select tests.eq((select email from public.contact_enquiries where topic = 'bulk_buyer'), 'amina@example.com', 'email is lower-cased');
select tests.eq((select status::text from public.contact_enquiries where topic = 'bulk_buyer'), 'new', 'a new enquiry is new');
select tests.ok((select user_id is null from public.contact_enquiries where topic = 'bulk_buyer'), 'a visitor enquiry has no user');
select tests.ok((select count(*) from public.audit_log where table_name = 'contact_enquiries' and action = 'INSERT') = 3,
  'each enquiry is audited');

-- A signed-in member is recognised.
select tests.act_as(1);
select public.submit_contact_enquiry('Member One', 'user1@test.local', null, 'account_support',
  'My withdrawal has been pending since Monday.');
select tests.act_super();
select tests.eq((select user_id from public.contact_enquiries where topic = 'account_support'), tests.uid(1),
  'a signed-in sender is linked to their account');

-- ---- Honeypot --------------------------------------------------------------------
set local role anon;
select public.submit_contact_enquiry('Bot', 'bot@example.com', null, 'other',
  'Buy cheap watches now, click here today', 'http://spam.example');
select tests.act_super();
select tests.eq((select count(*) from public.contact_enquiries where email = 'bot@example.com')::int, 0,
  'a filled honeypot stores nothing');

-- ---- Validation ------------------------------------------------------------------
set local role anon;
select tests.raises($$select public.submit_contact_enquiry('', 'a@b.co', null, 'other', 'A long enough message')$$,
  '%enter your name%', 'name is required');
select tests.raises($$select public.submit_contact_enquiry('X', '', '', 'other', 'A long enough message')$$,
  '%email address or a phone number%', 'an email or a phone number is required');
select tests.raises($$select public.submit_contact_enquiry('X', 'not-an-email', null, 'other', 'A long enough message')$$,
  '%email address does not look right%', 'a malformed email is refused');
select tests.raises($$select public.submit_contact_enquiry('X', null, 'abc', 'other', 'A long enough message')$$,
  '%phone number does not look right%', 'a malformed phone number is refused');
select tests.raises($$select public.submit_contact_enquiry('X', 'a@b.co', null, 'other', 'short')$$,
  '%at least 10 characters%', 'a very short message is refused');
select tests.raises($$select public.submit_contact_enquiry('X', 'a@b.co', null, 'other', repeat('x', 2001))$$,
  '%too long%', 'an over-long message is refused');
select tests.raises($$select public.submit_contact_enquiry('X', 'a@b.co', null, 'hacker', 'A long enough message')$$,
  '%what your enquiry is about%', 'an unknown topic is refused');
select tests.act_super();

-- ---- Visitors cannot read or answer anything ------------------------------------------
set local role anon;
select tests.raises($$select * from public.contact_enquiries$$, '%permission denied%', 'anon cannot read the table');
select tests.raises($$select * from public.list_contact_enquiries()$$, '%permission denied%', 'anon cannot list enquiries');
select tests.act_super();
select tests.act_as(1);
select tests.raises($$select * from public.list_contact_enquiries()$$, '%Only platform admins%', 'an investor cannot list enquiries');
select tests.raises($$select public.count_new_contact_enquiries()$$, '%Only platform admins%', 'an investor cannot count enquiries');
select tests.raises($$select public.reply_to_contact_enquiry(gen_random_uuid(), 'hi', 'email')$$,
  '%Only platform admins%', 'an investor cannot reply');
select tests.raises($$select public.set_contact_enquiry_status(gen_random_uuid(), 'closed')$$,
  '%Only platform admins%', 'an investor cannot close an enquiry');
select tests.raises($$select count(*) from public.enquiry_replies$$, '%permission denied%', 'signed-in users cannot read replies directly');
select tests.act_super();

-- ---- Admin reads and answers ------------------------------------------------------------
select tests.act_as(2);
select tests.eq(public.count_new_contact_enquiries(), 4, 'four enquiries are waiting');
select tests.eq((select count(*) from public.list_contact_enquiries())::int, 4, 'admin lists all four');
select tests.eq((select count(*) from public.list_contact_enquiries('closed'))::int, 0, 'none are closed');
select tests.raises($$select * from public.list_contact_enquiries('bogus')$$, '%Unknown status%', 'an unknown status filter is refused');
select tests.act_super();

create temp table t_ids as
  select (select id from public.contact_enquiries where topic = 'bulk_buyer')       as amina,
         (select id from public.contact_enquiries where topic = 'farmer_supplier') as phone_only,
         (select id from public.contact_enquiries where topic = 'other')           as email_only;
grant select on t_ids to authenticated;

select tests.act_as(2);
select tests.raises(format($$select public.reply_to_contact_enquiry(%L, 'Hello', 'telegram')$$, (select amina from t_ids)),
  '%Choose how%', 'the channel must be one we support');
select tests.raises(format($$select public.reply_to_contact_enquiry(%L, '   ', 'email')$$, (select amina from t_ids)),
  '%Write the reply%', 'an empty reply is refused');
select tests.raises(format($$select public.reply_to_contact_enquiry(%L, 'Hello', 'email')$$, (select phone_only from t_ids)),
  '%no email address%', 'cannot email an enquiry that has no email');
select tests.raises(format($$select public.reply_to_contact_enquiry(%L, 'Hello', 'whatsapp')$$, (select email_only from t_ids)),
  '%no phone number%', 'cannot phone an enquiry that has no number');
select tests.raises($$select public.reply_to_contact_enquiry(gen_random_uuid(), 'Hello', 'email')$$,
  '%not found%', 'an unknown enquiry is refused');

select public.reply_to_contact_enquiry((select amina from t_ids), 'Thank you. We can supply 5 tonnes monthly; a manager will call you.', 'email');
select tests.act_super();

select tests.eq((select status::text from public.contact_enquiries where id = (select amina from t_ids)), 'answered',
  'replying marks the enquiry answered');
select tests.eq((select handled_by from public.contact_enquiries where id = (select amina from t_ids)), tests.uid(2),
  'the answering admin is recorded');
select tests.eq((select count(*) from public.enquiry_replies where enquiry_id = (select amina from t_ids))::int, 1, 'one reply stored');
select tests.eq((select count(*) from public.notification_outbox
                  where enquiry_id = (select amina from t_ids) and template = 'enquiry_reply' and channel = 'email'
                    and to_address = 'amina@example.com' and recipient_id is null and farmer_id is null)::int, 1,
  'an email reply is queued to the enquirer, with no profile involved');
select tests.eq((select payload ->> 'name' from public.notification_outbox where template = 'enquiry_reply'), 'Amina Nakato',
  'the reply payload carries the enquirer''s name');
select tests.ok((select count(*) from public.audit_log where table_name = 'enquiry_replies') = 1, 'the reply is audited');

-- Phone / WhatsApp: recorded, nothing queued.
select tests.act_as(2);
select public.reply_to_contact_enquiry((select phone_only from t_ids), 'Called her; hub visit booked for Friday.', 'phone');
select tests.act_super();
select tests.eq((select status::text from public.contact_enquiries where id = (select phone_only from t_ids)), 'answered',
  'a phone answer marks the enquiry answered');
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_reply')::int, 1,
  'a phone answer queues no message');

-- The thread shows in the list, oldest first, with the admin's name.
select tests.act_as(2);
select public.reply_to_contact_enquiry((select amina from t_ids), 'Following up: please send your location.', 'email');
select tests.eq((select jsonb_array_length(replies) from public.list_contact_enquiries()
                  where id = (select amina from t_ids)), 2, 'the list carries the thread');
select tests.eq(public.count_new_contact_enquiries(), 2, 'answered enquiries drop out of the badge count');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox where template = 'enquiry_reply')::int, 2,
  'each email reply has its own queued message');

-- Replies are a record: they cannot be edited or removed, even by the owner role.
select tests.raises($$update public.enquiry_replies set body = 'changed'$$, '%append-only%', 'a reply cannot be edited');
select tests.raises($$delete from public.enquiry_replies$$, '%append-only%', 'a reply cannot be deleted');
select tests.raises($$delete from public.contact_enquiries$$, '%append-only%', 'an enquiry cannot be deleted');

-- ---- Close and reopen -----------------------------------------------------------------------
select tests.act_as(2);
select public.set_contact_enquiry_status((select email_only from t_ids), 'closed');
select tests.eq((select count(*) from public.list_contact_enquiries('closed'))::int, 1, 'a closed enquiry is listed as closed');
select tests.raises(format($$select public.reply_to_contact_enquiry(%L, 'Hello', 'email')$$, (select email_only from t_ids)),
  '%is closed%', 'a closed enquiry cannot be answered until reopened');
select public.set_contact_enquiry_status((select email_only from t_ids), 'open');
select tests.eq((select status from public.list_contact_enquiries() where id = (select email_only from t_ids)), 'new',
  'reopening an unanswered enquiry makes it new again');
select public.set_contact_enquiry_status((select amina from t_ids), 'closed');
select public.set_contact_enquiry_status((select amina from t_ids), 'open');
select tests.eq((select status from public.list_contact_enquiries() where id = (select amina from t_ids)), 'answered',
  'reopening an answered enquiry keeps it answered');
select tests.raises(format($$select public.set_contact_enquiry_status(%L, 'new')$$, (select amina from t_ids)),
  '%closed or open%', 'only closed or open can be asked for');
select tests.act_super();

-- ---- The outbox: exactly one addressee --------------------------------------------------------
select tests.raises(format($$insert into public.notification_outbox (recipient_id, enquiry_id, channel, to_address, template, idempotency_key)
  values (%L, %L, 'email', 'x@y.co', 'enquiry_reply', 'both')$$, tests.uid(1), (select amina from t_ids)),
  '%outbox_one_recipient%', 'a message cannot have both a member and an enquiry as addressee');
select tests.raises($$insert into public.notification_outbox (channel, to_address, template, idempotency_key)
  values ('email', 'x@y.co', 'enquiry_reply', 'neither')$$,
  '%outbox_one_recipient%', 'a message must have an addressee');

-- A stuck reply names the enquirer on the notification problems screen.
update public.notification_outbox set status = 'failed', attempts = 5, last_error = 'provider down'
 where id = (select id from public.notification_outbox where template = 'enquiry_reply' order by created_at, id limit 1);
select tests.act_as(2);
select tests.ok(exists(select 1 from public.list_notification_problems() where recipient_name = 'Amina Nakato'),
  'a failed reply shows the enquirer by name');
select tests.act_super();

-- ---- Rate limits ---------------------------------------------------------------------------------
-- Per email / phone: three an hour.
set local role anon;
select public.submit_contact_enquiry('Rate One', 'rate@example.com', null, 'other', 'First message here ok');
select public.submit_contact_enquiry('Rate One', 'rate@example.com', null, 'other', 'Second message here ok');
select public.submit_contact_enquiry('Rate One', 'rate@example.com', null, 'other', 'Third message here ok');
select tests.raises($$select public.submit_contact_enquiry('Rate One', 'rate@example.com', null, 'other', 'Fourth message here ok')$$,
  '%receiving a lot of messages%', 'a fourth enquiry from one email in an hour is refused');
select tests.act_super();

-- Per source address: five an hour, counted on a hash that never exposes the address.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.9, 10.0.0.1"}', true);
set local role anon;
select public.submit_contact_enquiry('Ip A', 'ip-a@example.com', null, 'other', 'Message number one here');
select public.submit_contact_enquiry('Ip B', 'ip-b@example.com', null, 'other', 'Message number two here');
select public.submit_contact_enquiry('Ip C', 'ip-c@example.com', null, 'other', 'Message number three here');
select public.submit_contact_enquiry('Ip D', 'ip-d@example.com', null, 'other', 'Message number four here');
select public.submit_contact_enquiry('Ip E', 'ip-e@example.com', null, 'other', 'Message number five here');
select tests.raises($$select public.submit_contact_enquiry('Ip F', 'ip-f@example.com', null, 'other', 'Message number six here')$$,
  '%receiving a lot of messages%', 'a sixth enquiry from one address in an hour is refused');
select tests.act_super();
select tests.ok((select bool_and(source_hash ~ '^[0-9a-f]{64}$') from public.contact_enquiries where name like 'Ip %'),
  'the stored source is a hash');
select tests.eq((select count(*) from public.contact_enquiries where source_hash::text like '%203.0.113.9%')::int, 0,
  'the raw address is never stored');

-- A different address is not affected.
select set_config('request.headers', '{"x-forwarded-for":"198.51.100.7"}', true);
set local role anon;
select public.submit_contact_enquiry('Ip G', 'ip-g@example.com', null, 'other', 'Message from elsewhere ok');
select tests.act_super();
select tests.eq((select count(*) from public.contact_enquiries where email = 'ip-g@example.com')::int, 1,
  'another address is not limited by the first');
select set_config('request.headers', '', true);

-- Overall: 200 an hour, however many addresses.
insert into public.contact_enquiries (name, email, topic, message)
select 'Flood ' || g, 'flood' || g || '@example.com', 'other', 'Flood message number ' || g
  from generate_series(1, 200) g;
set local role anon;
select tests.raises($$select public.submit_contact_enquiry('Late', 'late@example.com', null, 'other', 'A real person arrives late')$$,
  '%receiving a lot of messages%', 'the hourly total caps what a flood can store');
select tests.act_super();

-- Old enquiries do not count against anyone.
update public.contact_enquiries set created_at = now() - interval '2 hours';
set local role anon;
select public.submit_contact_enquiry('Late', 'late@example.com', null, 'other', 'A real person arrives late');
select tests.act_super();
select tests.eq((select count(*) from public.contact_enquiries where email = 'late@example.com')::int, 1,
  'limits only look at the last hour');

rollback;
