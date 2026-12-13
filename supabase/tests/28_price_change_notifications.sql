-- Investor price alerts: every active investor hears about every published price, once per
-- channel they have, and never about a price they were already told about.
begin;

select tests.make_user(2);                                   -- investor: email + phone
select tests.make_user(3);                                   -- investor: email only
select tests.make_user(4);                                   -- investor, suspended (loses roles)
select tests.make_user(5, 'corporate_investor');             -- holds both investor roles
select tests.make_user(6, 'platform_admin');                 -- staff: loses the investor role on the way in
update public.profiles set phone = '256772000002' where id = tests.uid(2);
update public.profiles set phone = '256772000005' where id = tests.uid(5);
delete from public.user_roles where user_id = tests.uid(4);

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
select id as maize from public.commodities where code = 'MAIZE' \gset

insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 1800, 1500, '2026-12-14 09:02:00+03');
select id as price1 from public.commodity_prices order by published_at desc limit 1 \gset

select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and idempotency_key like 'price:' || :'price1' || ':%' and channel = 'sms')::int,
                2, 'SMS goes to investors who have a phone (user 2 and 5)');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and idempotency_key like 'price:' || :'price1' || ':%' and channel = 'email')::int,
                3, 'email goes to every active investor with an address (users 2, 3 and 5), once even with two investor roles');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(6))::int,
                0, 'staff are not customers, so a platform admin gets no investor price alert');
select tests.eq((select count(*) from public.notification_outbox
                  where template = 'price_published' and recipient_id = tests.uid(4))::int,
                0, 'a user with no investor role is not alerted');
select tests.eq((select payload->>'sell_price_per_kg_ugx' from public.notification_outbox
                  where idempotency_key = 'price:' || :'price1' || ':' || tests.uid(2) || ':email'),
                '1500', 'the alert carries the published sell price');
select tests.eq((select payload->>'published_at' from public.notification_outbox
                  where idempotency_key = 'price:' || :'price1' || ':' || tests.uid(2) || ':email'),
                '2026-12-14 09:02 EAT', 'the time is shown in Kampala time');

-- A second price is a second alert.
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 1900, 1600, '2026-12-14 21:01:00+03');
select tests.eq((select count(*) from public.notification_outbox where template = 'price_published')::int,
                10, 'each new price queues its own alerts (2 texts and 3 emails each)');

rollback;
