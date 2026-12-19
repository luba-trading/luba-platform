-- An investor can turn off price alerts by text or by email, and it is enforced where the
-- message is queued: nobody else's alerts change, nothing else the platform sends is affected,
-- it takes effect for alerts already waiting, and turning it back on works.
begin;

select tests.make_user(2);                                   -- investor: email + phone
select tests.make_user(3);                                   -- investor: email + phone
select tests.make_user(4, 'platform_admin');
update public.profiles set phone = '256772000002' where id = tests.uid(2);
update public.profiles set phone = '256772000003' where id = tests.uid(3);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

-- 1. Everyone is on by default: both investors are alerted by text and by email.
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 1800, 1500, '2026-12-14 09:00:00+03');
select tests.eq((select count(*) from public.notification_outbox where template = 'price_published')::int, 4,
  'with nothing turned off, two investors get a text and an email each');

-- 2. Turning texts off removes the text that is still waiting, and only theirs.
select tests.act_as(2);
select public.set_notification_opt_out('price_alerts', 'sms', true);
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(2) and channel = 'sms')::int, 0,
  'their waiting text alert is removed straight away');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(2) and channel = 'email')::int, 1,
  'their email alert is untouched');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(3))::int, 2,
  'and the other investor''s alerts are untouched');

-- 3. A sent alert is a record: opting out does not rewrite it.
update public.notification_outbox set status = 'sent', sent_at = now()
 where template = 'price_published' and recipient_id = tests.uid(3) and channel = 'sms';
select tests.act_as(3);
select public.set_notification_opt_out('price_alerts', 'sms', true);
select tests.act_super();
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(3) and channel = 'sms'
                    and status = 'sent')::int, 1, 'an alert already sent stays on the record');
select tests.act_as(3);
select public.set_notification_opt_out('price_alerts', 'sms', false);
select tests.act_super();

-- 4. The next price respects it.
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 1900, 1600, '2026-12-14 21:00:00+03');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(2) and channel = 'sms'
                    and payload->>'sell_price_per_kg_ugx' = '1600')::int, 0,
  'a new price sends no text to someone who turned texts off');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(2) and channel = 'email'
                    and payload->>'sell_price_per_kg_ugx' = '1600')::int, 1,
  'but still sends them the email');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(3)
                    and payload->>'sell_price_per_kg_ugx' = '1600')::int, 2,
  'and the investor who turned it back on gets both');

-- 5. Turning both off silences the alerts; turning one back on restores only that one.
select tests.act_as(2);
select public.set_notification_opt_out('price_alerts', 'email', true);
select tests.eq((select count(*) from public.notification_opt_outs)::int, 2, 'they can see their own two choices');
select tests.act_super();
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 2000, 1700, '2026-12-15 09:00:00+03');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(2)
                    and payload->>'sell_price_per_kg_ugx' = '1700')::int, 0,
  'with both off, they hear nothing about the price');
select tests.act_as(2);
select public.set_notification_opt_out('price_alerts', 'email', false);
select tests.act_super();
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 2100, 1800, '2026-12-15 21:00:00+03');
select tests.eq((select array_agg(channel::text order by channel::text) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(2)
                    and payload->>'sell_price_per_kg_ugx' = '1800'),
  array['email'], 'turning only email back on brings back only the email');

-- 6. Turning off twice, or on when already on, is harmless.
select tests.act_as(2);
select public.set_notification_opt_out('price_alerts', 'sms', true);
select public.set_notification_opt_out('price_alerts', 'sms', true);
select tests.eq((select count(*) from public.notification_opt_outs where channel = 'sms')::int, 1, 'turning off twice records it once');
select public.set_notification_opt_out('price_alerts', 'email', false);

-- 7. It is only ever your own, and only for the kind of message that may be turned off.
select tests.act_as(3);
select tests.eq((select count(*) from public.notification_opt_outs)::int, 0, 'another investor sees none of their choices');
select tests.raises($$select public.set_notification_opt_out('withdrawals', 'sms', true)$$,
  '%cannot be turned off%', 'money messages cannot be turned off');
select tests.raises($$select public.set_notification_opt_out(null, 'sms', true)$$,
  '%cannot be turned off%', 'a missing kind is refused');
select tests.raises($$insert into public.notification_opt_outs (user_id, category, channel) values (auth.uid(), 'price_alerts', 'sms')$$,
  '%permission denied%', 'the table cannot be written directly');
select tests.raises($$select public.set_notification_opt_out('price_alerts', 'sms', null)$$,
  '%turn it off or on%', 'it must say off or on');

-- 8. A message about their own money still reaches someone who turned price alerts off.
select tests.act_super();
select public.enqueue_notification(tests.uid(2), 'deposit_credited', '{"amount_ugx": 50000}'::jsonb, 'optout-test-deposit');
select tests.eq((select count(*) from public.notification_outbox where idempotency_key like 'optout-test-deposit:%')::int, 2,
  'a deposit notice is still sent by text and email to someone who turned price alerts off');

-- 9. Nobody else can call it signed out.
select tests.ok(not has_function_privilege('anon', 'public.set_notification_opt_out(text, public.notification_channel, boolean)', 'execute'),
  'the public cannot call it');
select tests.ok(has_function_privilege('authenticated', 'public.set_notification_opt_out(text, public.notification_channel, boolean)', 'execute'),
  'signed-in users can');

rollback;
