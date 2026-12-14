-- Missed price alert: admins hear once per slot, only about active commodities that were
-- expected to have a price, and only after the window has closed.
begin;

select tests.make_user(2, 'platform_admin');                      -- email only
select tests.make_user(3, 'platform_admin');                      -- email + phone
select tests.make_user(4);                                        -- investor: never alerted
update public.profiles set phone = '256772000003' where id = tests.uid(3);

-- created_at is pinned: the check only counts commodities that existed at the slot time, so
-- defaulting to now() makes this test depend on the day it is run.
insert into public.commodities (code, name, is_active, created_at) values
  ('MAIZE', 'Maize', true, '2026-12-01 00:00:00+03'),
  ('BEANS', 'Beans', true, '2026-12-01 00:00:00+03'),
  ('RICE',  'Rice',  false, '2026-12-01 00:00:00+03');
select id as maize from public.commodities where code = 'MAIZE' \gset
select id as beans from public.commodities where code = 'BEANS' \gset

-- 14 Dec, 09:20 Kampala: the 09:00 window (30 min) is still open, so nothing is flagged for it.
select public.check_price_publication('2026-12-14 09:20:00+03');
select tests.eq((select count(*) from public.notification_outbox where idempotency_key like 'price_missing:202612140900:%')::int, 0,
  'no alert while the window is still open');

-- 09:45: the window has closed and neither active commodity has a price.
select tests.eq(public.check_price_publication('2026-12-14 09:45:00+03'), 2, 'two unpriced active commodities are found');
select tests.eq((select count(*) from public.notification_outbox where idempotency_key like 'price_missing:202612140900:%')::int, 3,
  'each admin is told on every channel they have (email + SMS and email)');
select tests.eq((select count(*) from public.notification_outbox where recipient_id = tests.uid(4))::int, 0, 'investors are not alerted');
select tests.eq((select payload->'commodities' from public.notification_outbox
                  where idempotency_key = 'price_missing:202612140900:' || tests.uid(2) || ':email'),
                '["Beans", "Maize"]'::jsonb, 'the alert names the unpriced commodities');

-- Running it again for the same slot adds nothing.
select public.check_price_publication('2026-12-14 09:50:00+03');
select tests.eq((select count(*) from public.notification_outbox where idempotency_key like 'price_missing:202612140900:%')::int, 3,
  'a repeat run for the same slot does not repeat the alert');

-- 21:45 the same day: Maize was priced at 21:02, Beans was not, Cocoa did not exist at 21:00, Rice is inactive.
insert into public.commodities (code, name, is_active, created_at) values ('COCOA', 'Cocoa', true, '2026-12-14 21:30:00+03');
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 1800, 1500, '2026-12-14 21:02:00+03');
select tests.eq(public.check_price_publication('2026-12-14 21:45:00+03'), 1, 'only the unpriced commodity that was expected is found');
select tests.eq((select payload->'commodities' from public.notification_outbox
                  where idempotency_key = 'price_missing:202612142100:' || tests.uid(2) || ':email'),
                '["Beans"]'::jsonb, 'the 21:00 alert lists Beans only');

-- A price published inside the window counts, even a little early.
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'beans'::uuid, 900, 700, '2026-12-15 08:45:00+03');
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'maize'::uuid, 1800, 1500, '2026-12-15 09:01:00+03');
select tests.eq(public.check_price_publication('2026-12-15 09:45:00+03'), 1,
  'Cocoa, created before this slot and still unpriced, is now flagged');
select tests.eq((select payload->'commodities' from public.notification_outbox
                  where idempotency_key = 'price_missing:202612150900:' || tests.uid(2) || ':email'),
                '["Cocoa"]'::jsonb, 'the morning alert lists Cocoa only');
select id as cocoa from public.commodities where code = 'COCOA' \gset
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, published_at)
  values (:'cocoa'::uuid, 5000, 4500, '2026-12-15 09:10:00+03');
select tests.eq(public.check_price_publication('2026-12-15 10:00:00+03'), 0, 'nothing is flagged once every active commodity is priced');

-- Only the server can run it.
select tests.act_as(2);
select tests.raises($$select public.check_price_publication()$$, '%permission denied%', 'an admin client cannot run the check');
select tests.act_super();

rollback;
