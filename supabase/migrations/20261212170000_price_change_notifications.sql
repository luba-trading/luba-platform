-- Investor price-change notifications (proposal §5 / Module 5)
-- ============================================================
-- "Automatic SMS and email alerts to all investors on every price update."
--
-- When a commodity price is published, queue an SMS and/or email for every
-- active investor / corporate_investor account. Idempotent per (price, recipient,
-- channel) via notification_outbox.idempotency_key.
--
-- This is a best-effort fan-out: inserts into the outbox happen in the same
-- transaction as the price publish (so a publish is never "silent" in the DB),
-- while actual delivery is handled asynchronously by the dispatcher.

create or replace function public._notify_price_published()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  _commodity_name text;
  _commodity_code text;
begin
  select c.name, c.code into _commodity_name, _commodity_code
  from public.commodities c where c.id = new.commodity_id;

  -- SMS to active investors with a phone number.
  insert into public.notification_outbox
    (recipient_id, channel, to_address, template, payload, idempotency_key)
  select
    p.id,
    'sms'::public.notification_channel,
    p.phone,
    'price_published',
    jsonb_build_object(
      'commodity', coalesce(_commodity_name, _commodity_code, 'Commodity'),
      'commodity_code', _commodity_code,
      'buy_price_per_kg_ugx', new.buy_price_per_kg_ugx,
      'sell_price_per_kg_ugx', new.sell_price_per_kg_ugx,
      'published_at', to_char(new.published_at at time zone 'Africa/Kampala', 'YYYY-MM-DD HH24:MI') || ' EAT'
    ),
    'price:' || new.id::text || ':' || p.id::text || ':sms'
  from public.profiles p
  join public.user_roles ur on ur.user_id = p.id and ur.role in ('investor', 'corporate_investor')
  where p.is_active = true
    and p.account_status not in ('suspended', 'closed')
    and coalesce(trim(p.phone), '') <> ''
  on conflict (idempotency_key) do nothing;

  -- Email to active investors with an email address.
  insert into public.notification_outbox
    (recipient_id, channel, to_address, template, payload, idempotency_key)
  select
    p.id,
    'email'::public.notification_channel,
    p.email,
    'price_published',
    jsonb_build_object(
      'commodity', coalesce(_commodity_name, _commodity_code, 'Commodity'),
      'commodity_code', _commodity_code,
      'buy_price_per_kg_ugx', new.buy_price_per_kg_ugx,
      'sell_price_per_kg_ugx', new.sell_price_per_kg_ugx,
      'published_at', to_char(new.published_at at time zone 'Africa/Kampala', 'YYYY-MM-DD HH24:MI') || ' EAT'
    ),
    'price:' || new.id::text || ':' || p.id::text || ':email'
  from public.profiles p
  join public.user_roles ur on ur.user_id = p.id and ur.role in ('investor', 'corporate_investor')
  where p.is_active = true
    and p.account_status not in ('suspended', 'closed')
    and coalesce(trim(p.email), '') <> ''
  on conflict (idempotency_key) do nothing;

  return new;
end;
$$;

drop trigger if exists commodity_prices_notify_investors on public.commodity_prices;
create trigger commodity_prices_notify_investors
  after insert on public.commodity_prices
  for each row execute function public._notify_price_published();

comment on function public._notify_price_published() is
  'Queues price_published SMS/email to active investors on every published price row.';
