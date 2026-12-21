-- An investor changes their own phone number: no approval, the same rules as when it was first
-- captured, never silent (the old number and the email are told), waiting texts follow the
-- number, and only active investors can do it.
begin;

select tests.make_user(1);                        -- investor with a number
select tests.make_user(2);                        -- investor with none
select tests.make_user(3);                        -- another investor, owns a number
select tests.make_user(4, 'hub_manager');         -- staff
select tests.make_user(5);                        -- suspended investor
select tests.make_user(6);                        -- restricted investor
select tests.make_user(7);                        -- investor with waiting messages
update public.profiles set phone = '256772000001' where id = tests.uid(1);
update public.profiles set phone = '256772000003' where id = tests.uid(3);
update public.profiles set phone = '256772000005' where id = tests.uid(5);
update public.profiles set phone = '256772000006' where id = tests.uid(6);
update public.profiles set phone = '256772000007' where id = tests.uid(7);
select set_config('luba.account_write', 'on', true);
update public.profiles set account_status = 'suspended' where id = tests.uid(5);
update public.profiles set account_status = 'restricted', restrictions = array['withdrawals']::public.account_restriction[]
 where id = tests.uid(6);
select set_config('luba.account_write', '', true);

-- 1. Any usual way of writing a number is accepted and stored as 256….
select tests.act_as(1);
select tests.eq(public.update_my_phone('0772 123 456'), '256772123456', 'a local number gets the country code');
select tests.eq((select phone from public.profiles where id = tests.uid(1)), '256772123456', 'and is stored');
select tests.eq(public.update_my_phone('+256 701 555 000'), '256701555000', 'an international number with a plus and spaces is accepted');
select tests.eq(public.update_my_phone('772-999-888'), '256772999888', 'a number without the leading zero is accepted');
select tests.eq(public.update_my_phone('+44 7700 900123'), '447700900123', 'another country''s number keeps its own code');

-- 2. Bad numbers are refused.
select tests.raises($$select public.update_my_phone('12345')$$, '%with its country code%', 'a short number');
select tests.raises($$select public.update_my_phone('+256 772 12')$$, '%with its country code%', 'a Ugandan number with too few digits');
select tests.raises($$select public.update_my_phone('not a number')$$, '%with its country code%', 'text');
select tests.raises($$select public.update_my_phone(null)$$, '%with its country code%', 'nothing');
select tests.raises($$select public.update_my_phone('+44 7700 900123')$$, '%already your number%', 'the number they already have');
select tests.raises($$select public.update_my_phone('0772 000 003')$$, '%already registered on another account%',
  'a number that belongs to another account, written differently');

-- 3. The change is never silent: the OLD number and the email are told, both masked.
select tests.act_super();
insert into public.notification_outbox (recipient_id, channel, to_address, template, payload, idempotency_key, status)
values (tests.uid(7), 'sms', '256772000007', 'deposit_credited', '{"amount_ugx": 1000, "reference": "A"}', 'wait-1', 'pending'),
       (tests.uid(7), 'sms', '256772000007', 'deposit_credited', '{"amount_ugx": 2000, "reference": "B"}', 'sent-1', 'pending'),
       (tests.uid(7), 'email', 'user7@test.local', 'deposit_credited', '{"amount_ugx": 1000, "reference": "A"}', 'wait-2', 'pending');
update public.notification_outbox set status = 'sent', sent_at = now() where idempotency_key = 'sent-1';
select tests.act_as(7);
select public.update_my_phone('0701 000 777');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox
                  where recipient_id = tests.uid(7) and template = 'phone_changed' and channel = 'sms')::int, 1,
  'one text about the change');
select tests.eq((select to_address from public.notification_outbox
                  where recipient_id = tests.uid(7) and template = 'phone_changed' and channel = 'sms'),
  '256772000007', 'goes to the OLD number');
select tests.eq((select to_address from public.notification_outbox
                  where recipient_id = tests.uid(7) and template = 'phone_changed' and channel = 'email'),
  'user7@test.local', 'and an email goes to the address on the account');
select tests.eq((select payload ->> 'new_phone' from public.notification_outbox
                  where recipient_id = tests.uid(7) and template = 'phone_changed' and channel = 'sms'),
  repeat('•', 9) || '777', 'the new number is masked in it');
select tests.eq((select payload ->> 'old_phone' from public.notification_outbox
                  where recipient_id = tests.uid(7) and template = 'phone_changed' and channel = 'sms'),
  repeat('•', 9) || '007', 'and so is the old one');
select tests.ok(not exists (select 1 from public.notification_outbox
                  where template = 'phone_changed' and recipient_id = tests.uid(7)
                    and (payload::text like '%256772000007%' or payload::text like '%256701000777%')),
  'neither full number is in the message');
select tests.eq((select count(*) from public.notification_outbox
                  where recipient_id = tests.uid(7) and template = 'phone_changed' and to_address = '256701000777')::int, 0,
  'nothing about the change is texted to the new number');

-- 4. Texts still waiting follow the number; one already sent is a record and stays.
select tests.eq((select to_address from public.notification_outbox where idempotency_key = 'wait-1'),
  '256701000777', 'a waiting text now goes to the new number');
select tests.eq((select to_address from public.notification_outbox where idempotency_key = 'sent-1'),
  '256772000007', 'a text already sent keeps the number it went to');
select tests.eq((select to_address from public.notification_outbox where idempotency_key = 'wait-2'),
  'user7@test.local', 'and a waiting email is untouched');

-- 5. Someone with no number can add one: the email says so, there is no old number to text.
select tests.act_as(2);
select tests.eq(public.update_my_phone('0772 111 222'), '256772111222', 'an investor with no number can add one');
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox
                  where recipient_id = tests.uid(2) and template = 'phone_changed' and channel = 'email')::int, 1,
  'and is emailed about it');
select tests.eq((select count(*) from public.notification_outbox
                  where recipient_id = tests.uid(2) and template = 'phone_changed' and channel = 'sms')::int, 0,
  'with no text, since there was no old number');
select tests.ok((select payload ->> 'old_phone' is null from public.notification_outbox
                  where recipient_id = tests.uid(2) and template = 'phone_changed' and channel = 'email'),
  'and no old number in it');

-- 6. Who can do it.
select tests.act_as(4);
select tests.raises($$select public.update_my_phone('0772 333 444')$$, '%Only investors%', 'staff cannot');
select tests.act_as(5);
select tests.raises($$select public.update_my_phone('0772 333 444')$$, '%suspended%', 'a suspended account cannot');
select tests.act_as(6);
select tests.eq(public.update_my_phone('0772 555 666'), '256772555666', 'a restricted account can: the restrictions are about money');

-- 7. It is recorded, and nothing else can change a phone number.
select tests.act_super();
select tests.eq((select new_data ->> 'phone' from public.audit_log
                  where table_name = 'profiles' and record_id = tests.uid(2)::text and action = 'UPDATE'
                    and new_data ->> 'phone' = '256772111222' limit 1), '256772111222', 'the change is in the audit trail');
select tests.eq((select actor_id from public.audit_log
                  where table_name = 'profiles' and record_id = tests.uid(2)::text and action = 'UPDATE'
                    and new_data ->> 'phone' = '256772111222' limit 1), tests.uid(2), 'as theirs');
select tests.act_as(1);
select tests.raises($$update public.profiles set phone = '256700000000' where id = auth.uid()$$, '%permission denied%',
  'a direct update of the profile is still refused');

-- 8. Who can call it.
select tests.act_super();
select tests.ok(not has_function_privilege('anon', 'public.update_my_phone(text)', 'execute'), 'the public cannot call it');
select tests.ok(has_function_privilege('authenticated', 'public.update_my_phone(text)', 'execute'), 'signed-in users can, and are checked inside');

rollback;
