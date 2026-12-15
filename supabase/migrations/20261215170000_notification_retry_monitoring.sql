-- Enforce the attempt limit even when a worker crashes without reporting failure.
-- A stale claim might already have reached the provider; do NOT call it undelivered.
create or replace function public.claim_notifications(_limit integer default 25)
returns setof public.notification_outbox
language plpgsql security definer set search_path = '' as $$
declare
  _max integer;
  _batch integer := greatest(1, least(coalesce(_limit, 25), 100));
begin
  select coalesce(notification_max_attempts, 5) into _max from public.platform_settings limit 1;
  _max := coalesce(_max, 5);

  -- SKIP LOCKED keeps concurrent dispatchers from changing the same row. Cap
  -- cleanup per invocation too, so a large backlog cannot monopolise the job.
  with exhausted as (
    select id from public.notification_outbox
     where attempts >= _max and (
       status = 'pending' or (status = 'sending' and claimed_at < now() - interval '10 minutes')
     )
     order by created_at, id limit _batch for update skip locked
  )
  update public.notification_outbox o
     set status = 'failed',
         last_error = left(case when o.status = 'sending'
           then 'Delivery status unknown after a stale claim; check provider before any retry.'
           else 'Retry limit reached; check provider before any retry.' end
           || case when nullif(o.last_error, '') is null then '' else ' Previous error: ' || o.last_error end, 500)
    from exhausted e where o.id = e.id;

  return query
  with due as (
    select id from public.notification_outbox
    where attempts < _max and (
      (status = 'pending' and next_attempt_at <= now())
      or (status = 'sending' and claimed_at < now() - interval '10 minutes')
    )
    order by next_attempt_at, id
    limit _batch for update skip locked
  )
  update public.notification_outbox o
     set status = 'sending', claimed_at = now(), attempts = o.attempts + 1
    from due where o.id = due.id
  returning o.*;
end;
$$;
-- CREATE OR REPLACE retains the existing service-role-only execute grant.

-- No payload or recipient address is returned. No re-send action is provided:
-- an ambiguous stale claim may already have been accepted by the provider.
create function public.list_notification_problems()
returns table (
  id uuid, created_at timestamptz, recipient_name text, channel text,
  template text, status text, attempts integer, max_attempts integer,
  next_attempt_at timestamptz, claimed_at timestamptz,
  last_error text, provider_reference text, total_count bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare _max integer;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can view notification problems' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(notification_max_attempts, 5) into _max from public.platform_settings limit 1;
  _max := coalesce(_max, 5);
  return query
  select n.id, n.created_at, coalesce(nullif(trim(p.full_name), ''), f.full_name, 'Recipient'),
         n.channel::text, n.template, n.status::text, n.attempts, _max,
         n.next_attempt_at, n.claimed_at, n.last_error, n.provider_reference, count(*) over ()
    from public.notification_outbox n
    left join public.profiles p on p.id = n.recipient_id
    left join public.farmers f on f.id = n.farmer_id
   where n.status = 'failed'
      or (n.status = 'pending' and (n.attempts > 0 or n.next_attempt_at < now() - interval '1 hour'))
      or (n.status = 'sending' and n.claimed_at < now() - interval '10 minutes')
   order by case when n.status = 'failed' then 0 when n.status = 'sending' then 1 else 2 end,
            n.created_at desc, n.id
   limit 100;
end;
$$;
revoke all on function public.list_notification_problems() from public, anon, authenticated;
grant execute on function public.list_notification_problems() to authenticated;
