-- Missed price publication alert.
--
-- Prices are set by a person at 09:00 and 21:00 (Kampala). Nothing can publish them
-- on the admins' behalf, so the job here is to notice when the window has closed with
-- an active commodity still unpriced and tell every active platform admin, once per slot.
--
--  * A slot counts as missed when price_window_minutes have passed since the slot time
--    and an active commodity has no price published from (slot - window) onwards.
--  * Commodities created after the slot are not expected to have a price for it.
--  * One alert per admin per slot (the event key carries the slot and the admin), so a
--    schedule that runs every few minutes does not repeat itself.
--  * Messages go through the notifications outbox; this function sends nothing itself.
--  * `_now` exists so tests can pick the time. The edge function never passes it.

create or replace function public.check_price_publication(_now timestamptz default now())
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  _window     interval;
  _local      timestamp := _now at time zone 'Africa/Kampala';
  _slot_local timestamp;
  _slot_at    timestamptz;
  _missing    text[];
  _admin      uuid;
begin
  select price_window_minutes * interval '1 minute' into _window from public.platform_settings;

  -- The most recent slot whose window has closed.
  select max(s) into _slot_local
  from (values
    (date_trunc('day', _local) + time '09:00'),
    (date_trunc('day', _local) + time '21:00'),
    (date_trunc('day', _local) - interval '1 day' + time '21:00')
  ) as v (s)
  where s + _window <= _local;

  if _slot_local is null then
    return 0;
  end if;
  _slot_at := _slot_local at time zone 'Africa/Kampala';

  select coalesce(array_agg(c.name order by c.name), '{}') into _missing
  from public.commodities c
  where c.is_active
    and c.created_at <= _slot_at
    and not exists (
      select 1 from public.commodity_prices p
      where p.commodity_id = c.id and p.published_at >= _slot_at - _window
    );

  if cardinality(_missing) = 0 then
    return 0;
  end if;

  for _admin in
    select distinct ur.user_id
    from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.role = 'platform_admin' and p.is_active
  loop
    perform public.enqueue_notification(
      _admin,
      'price_missing',
      jsonb_build_object('slot', to_char(_slot_local, 'YYYY-MM-DD HH24:MI'),
                         'commodities', to_jsonb(_missing)),
      'price_missing:' || to_char(_slot_local, 'YYYYMMDDHH24MI') || ':' || _admin::text);
  end loop;

  return cardinality(_missing);
end;
$$;

revoke execute on function public.check_price_publication(timestamptz) from public, anon, authenticated;
