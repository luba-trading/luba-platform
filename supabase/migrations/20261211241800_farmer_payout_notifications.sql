-- Telling a farmer about their money, and giving them somewhere to see it.
-- =====================================================================
-- A payout moved real money to a farmer's Mobile Money and queued nothing. The
-- farmer's only way to know was a phone call, and the only way to check was to
-- ask. That is the wrong way round: this is the event a farmer cares about most
-- and it was the one event with no message.
--
-- 1. `farmer_payout_paid` and `farmer_payout_cancelled` are queued in the same
--    transaction as the status change, through the same enqueue_notification()
--    the collections and trades use, so a retried payout cannot send twice.
-- 2. A farmer registered at a hub is not a user: `register_farmer()` creates a
--    `farmers` row and no profile, so `notification_outbox.recipient_id` — a
--    foreign key to profiles — cannot address them at all. The outbox gains a
--    `farmer_id` and a rule that a message goes to exactly one of the two.
-- 3. `get_my_farmer_payouts()` and `get_my_farmer_owed()` so a farmer with a
--    login sees what has been paid and what is still owed without asking.
--
-- Deliberately NOT notified: a payout being requested or approved. Those are
-- internal steps and the money has not moved. Telling a farmer an amount is
-- coming and then cancelling it is worse than silence until it is actually sent.

-- ---------------------------------------------------------------------
-- 1. An outbox row can address a farmer who has no login
-- ---------------------------------------------------------------------
alter table public.notification_outbox
  add column farmer_id uuid references public.farmers (id) on delete restrict;

alter table public.notification_outbox
  alter column recipient_id drop not null;

-- Exactly one addressee, never both and never neither: the dispatcher reads
-- `to_address` and does not care which kind of row it is, but a person reading
-- the dispatch log needs to know who a message was meant for.
alter table public.notification_outbox
  add constraint outbox_one_recipient
    check (num_nonnulls(recipient_id, farmer_id) = 1);

-- The dispatch-log view reports who a stuck message was for; carry the farmer
-- through so a stuck payout message names the farmer rather than showing null.
-- Dropped first: `create or replace view` cannot insert a column in the middle
-- of the list, and the order matters for `select *` readers.
drop view if exists public.notification_outbox_problems;
create view public.notification_outbox_problems
with (security_invoker = true) as
select id, recipient_id, farmer_id, channel, template, status, attempts,
       next_attempt_at, last_error, created_at
from public.notification_outbox
where status = 'failed'
   or (status = 'pending' and next_attempt_at < now() - interval '1 hour')
   or (status = 'sending'  and claimed_at  < now() - interval '30 minutes');

-- ---------------------------------------------------------------------
-- 2. Which farmer is the caller? One helper, so the answer cannot drift
-- ---------------------------------------------------------------------
-- A farmer record is linked to a login either directly (`user_id`) or, when the
-- hub registered them before they signed up, by the phone number on their
-- verified profile. Both are how a farmer ends up in the system in practice.
create or replace function public._my_farmer_id()
returns uuid
language sql stable security definer set search_path = '' as $$
  select f.id
  from public.farmers f
  where f.user_id = auth.uid()
     or (f.user_id is null
         and f.phone is not null
         and f.phone = (select p.phone from public.profiles p where p.id = auth.uid()))
  order by f.user_id nulls last
  limit 1
$$;

revoke execute on function public._my_farmer_id() from public, anon, authenticated;

-- The deliveries screen already did this lookup inline; use the helper so there
-- is one definition of "this login's farmer record". The body is unchanged
-- except for the lookup, so the shape here matches 20261211241000 exactly —
-- including `price_agreed_on`, which Postgres will not let a redefinition drop.
create or replace function public.get_my_farmer_deliveries()
returns table (
  lot_code        text,
  commodity       text,
  hub             text,
  quality_grade   text,
  accepted_grams  bigint,
  held_grams      bigint,
  price_per_kg    bigint,
  price_agreed_on date,
  received_at     timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _farmer uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  _farmer := public._my_farmer_id();
  if _farmer is null then
    return;
  end if;

  return query
  select l.lot_code, c.name, h.name, l.quality_grade,
         l.accepted_grams,
         coalesce(sum(m.grams), 0)::bigint,
         coalesce(fp.price_per_kg_ugx, l.farmer_price_per_kg_ugx),
         fp.agreed_on,
         l.received_at
  from public.stock_lots l
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  left join public.lot_movements m
    on m.lot_id = l.id and m.owner_kind = 'farmer' and m.owner_id = l.farmer_id
  left join public.farmer_lot_prices fp on fp.lot_id = l.id
  where l.farmer_id = _farmer and l.arrangement = 'consignment'
  group by l.id, c.name, h.name, fp.price_per_kg_ugx, fp.agreed_on
  order by l.received_at desc;
end;
$$;

revoke execute on function public.get_my_farmer_deliveries() from public, anon;
grant  execute on function public.get_my_farmer_deliveries() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Addressing a message to a farmer
-- ---------------------------------------------------------------------
-- A farmer with a login has a profile, and that is where phone and email live,
-- so go through the ordinary path and they get both channels. A farmer without
-- one still has a number that was validated when the hub registered them, so an
-- SMS reaches them. Nothing is queued when there is nowhere to send.
create or replace function public.enqueue_farmer_notification(
  _farmer_id uuid,
  _template  text,
  _payload   jsonb,
  _event_key text
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  _f public.farmers;
begin
  select * into _f from public.farmers where id = _farmer_id;
  if not found then
    return 0;
  end if;

  if _f.user_id is not null then
    return public.enqueue_notification(_f.user_id, _template, _payload, _event_key);
  end if;

  -- No login: SMS to the register number. `register_farmer()` only stores a
  -- number it normalised to 2567XXXXXXXX, but rows carried over from before it
  -- did that may hold anything, so the shape is checked again here rather than
  -- trusting a column.
  if coalesce(_f.phone, '') ~ '^2567[0-9]{8}$' then
    insert into public.notification_outbox
      (farmer_id, channel, to_address, template, payload, idempotency_key)
    values (_f.id, 'sms', _f.phone, _template, coalesce(_payload, '{}'), _event_key || ':sms')
    on conflict (idempotency_key) do nothing;
    if found then
      return 1;
    end if;
  end if;

  return 0;
end;
$$;

revoke execute on function public.enqueue_farmer_notification(uuid, text, jsonb, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Queue the message when the money actually moves
-- ---------------------------------------------------------------------
create or replace function public.farmer_payouts_notify()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Only a real change of state, so an update that touches the note alone does
  -- not re-queue anything.
  if new.status = old.status then
    return null;
  end if;

  if new.status = 'paid' then
    perform public.enqueue_farmer_notification(
      new.farmer_id,
      'farmer_payout_paid',
      jsonb_build_object(
        'amount_ugx', new.amount_ugx,
        'reference',  new.payout_reference,
        'method',     new.method),
      'farmer_payout:' || new.id::text || ':paid');

  elsif new.status = 'cancelled' then
    -- Whoever requested the payout may already have told the farmer an amount
    -- was coming. A cancellation with its reason closes that loop.
    perform public.enqueue_farmer_notification(
      new.farmer_id,
      'farmer_payout_cancelled',
      jsonb_build_object(
        'amount_ugx', new.amount_ugx,
        'reason',     new.cancel_reason),
      'farmer_payout:' || new.id::text || ':cancelled');
  end if;

  return null;
end;
$$;

create trigger farmer_payouts_notify after update on public.farmer_payouts
  for each row execute function public.farmer_payouts_notify();

-- ---------------------------------------------------------------------
-- 5. What a farmer can see for themselves
-- ---------------------------------------------------------------------
-- Their own payouts, in their own words: what was sent, how, and when. This is
-- the screen that replaces the phone call.
--
-- `note` is deliberately not returned: it is where staff write to each other
-- ("half of the maize, agreed with Sarah on the phone"). `cancel_reason` is,
-- because it is written for the farmer to read.
create or replace function public.get_my_farmer_payouts()
returns table (
  id            uuid,
  amount_ugx    bigint,
  method        public.withdrawal_method,
  reference     text,
  status        public.farmer_payout_status,
  requested_at  timestamptz,
  paid_at       timestamptz,
  cancel_reason text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _farmer uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  _farmer := public._my_farmer_id();
  if _farmer is null then
    return;
  end if;

  return query
  select p.id, p.amount_ugx, p.method, p.payout_reference, p.status,
         p.requested_at, p.paid_at, p.cancel_reason
  from public.farmer_payouts p
  where p.farmer_id = _farmer
  order by p.requested_at desc
  limit 100;
end;
$$;

revoke execute on function public.get_my_farmer_payouts() from public, anon;
grant  execute on function public.get_my_farmer_payouts() to authenticated;

-- One row: what the farmer is owed right now, and what is already on its way, so
-- "has it been paid?" has a single answer at the top of the screen. "Owed" and
-- "on its way" are shown separately on purpose — money that has been approved
-- but not sent is not in the farmer's pocket yet.
create or replace function public.get_my_farmer_owed()
returns table (
  farmer_name     text,
  owed_ugx        bigint,
  on_its_way_ugx  bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _farmer uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  _farmer := public._my_farmer_id();
  if _farmer is null then
    return;
  end if;

  return query
  select f.full_name,
         coalesce(public._account_balance(public._farmer_account(_farmer)), 0)::bigint,
         coalesce((select sum(p.amount_ugx) from public.farmer_payouts p
                    where p.farmer_id = _farmer
                      and p.status in ('requested', 'approved')), 0)::bigint
  from public.farmers f
  where f.id = _farmer;
end;
$$;

revoke execute on function public.get_my_farmer_owed() from public, anon;
grant  execute on function public.get_my_farmer_owed() to authenticated;
