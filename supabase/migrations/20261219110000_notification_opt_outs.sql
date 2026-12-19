-- An investor can stop price alerts, by text or by email
-- =====================================================================
-- `_notify_price_published()` queues an SMS and an email to every active investor on every
-- published price (20261212170000). That is the one message an investor did not ask for and
-- does not need: everything else the platform sends is about their own money, trades, offers
-- or account (a deposit credited, a withdrawal paid, an identity check decided), and stays on.
-- Nothing let anyone turn the price alerts off.
--
-- This adds the opt-out, and it is enforced where the message is queued, not on a screen:
--
--   * `notification_opt_outs` holds one row per (person, category, channel) they have turned
--     off. No row means on, so every existing investor keeps getting alerts until they choose.
--   * `set_notification_opt_out()` is how a person changes their own; there is no argument for
--     whose, it is always the caller. A client cannot write the table.
--   * `_notify_price_published()` skips anyone who has opted out of that channel.
--   * Turning an alert off also removes that person's price alerts still waiting to be sent on
--     that channel, so it takes effect now, not at the next price. Messages already handed to
--     the provider cannot be recalled.
--
-- Only `price_alerts` can be turned off. The category list is a check constraint, so adding a
-- second optional kind of message later is a deliberate change, and a transactional message
-- (money, trades, identity) cannot be added to it by accident.

create table public.notification_opt_outs (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  category   text not null check (category in ('price_alerts')),
  channel    public.notification_channel not null,
  created_at timestamptz not null default now(),
  primary key (user_id, category, channel)
);

alter table public.notification_opt_outs enable row level security;

create policy notification_opt_outs_select on public.notification_opt_outs
  for select to authenticated using (user_id = auth.uid());

revoke all on public.notification_opt_outs from anon, authenticated;
grant select on public.notification_opt_outs to authenticated;

create or replace function public.set_notification_opt_out(
  _category   text,
  _channel    public.notification_channel,
  _opted_out  boolean
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _opted_out is null then
    raise exception 'Say whether to turn it off or on';
  end if;
  if _category is distinct from 'price_alerts' then
    raise exception 'That kind of message cannot be turned off';
  end if;

  if _opted_out then
    insert into public.notification_opt_outs (user_id, category, channel)
    values (_me, _category, _channel)
    on conflict do nothing;

    -- Takes effect now: drop what is queued for this person on this channel and not yet
    -- handed to the provider. Rows being sent, sent or failed are a record, so they stay.
    delete from public.notification_outbox
     where recipient_id = _me and channel = _channel
       and template = 'price_published' and status = 'pending';
  else
    delete from public.notification_opt_outs
     where user_id = _me and category = _category and channel = _channel;
  end if;
end;
$$;
revoke all on function public.set_notification_opt_out(text, public.notification_channel, boolean)
  from public, anon, authenticated;
grant execute on function public.set_notification_opt_out(text, public.notification_channel, boolean)
  to authenticated;

-- The price fan-out, unchanged except that anyone who has turned that channel off is skipped.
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

  -- SMS to active investors with a phone number who have not turned texts off.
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
    and not exists (select 1 from public.notification_opt_outs o
                     where o.user_id = p.id and o.category = 'price_alerts' and o.channel = 'sms')
  on conflict (idempotency_key) do nothing;

  -- Email to active investors with an email address who have not turned emails off.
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
    and not exists (select 1 from public.notification_opt_outs o
                     where o.user_id = p.id and o.category = 'price_alerts' and o.channel = 'email')
  on conflict (idempotency_key) do nothing;

  return new;
end;
$$;

comment on table public.notification_opt_outs is
  'What a person has turned off, one row per category and channel. No row means on. Only optional messages can appear here.';
