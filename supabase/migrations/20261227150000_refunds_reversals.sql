-- Fee refunds and marketplace trade reversals. One admin requests, a different admin approves.
-- Nothing is edited or deleted: each approval posts new ledger, stock and cost rows.

create table public.reversal_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('marketplace_fee', 'buyback_fee', 'marketplace_trade')),
  target_id uuid not null,          -- listing_offers.id or buyback_matches.id
  amount_ugx bigint not null check (amount_ugx >= 0),
  reason text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'cancelled')),
  requested_by uuid not null references auth.users(id),
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  journal_entry_id uuid references public.journal_entries(id)
);
create unique index reversal_one_pending on public.reversal_requests (target_id) where status = 'pending';
alter table public.reversal_requests enable row level security;
revoke all on public.reversal_requests from anon, authenticated;
create trigger trg_audit_reversal_requests after insert or update on public.reversal_requests
  for each row execute function public.audit_row_change();
create trigger trg_no_delete_reversal_requests before delete on public.reversal_requests
  for each row execute function public.forbid_mutation();

create function public._fee_refunded(_target uuid) returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount_ugx), 0)::bigint from public.reversal_requests
   where target_id = _target and status = 'approved' and kind <> 'marketplace_trade';
$$;
create function public._trade_reversed(_offer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reversal_requests
    where target_id = _offer and status = 'approved' and kind = 'marketplace_trade');
$$;
revoke execute on function public._fee_refunded(uuid), public._trade_reversed(uuid) from public, anon, authenticated;

create function public.request_reversal(_kind text, _target_id uuid, _reason text, _amount_ugx bigint default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  _fee bigint;
  _id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can request a refund or reversal' using errcode = 'insufficient_privilege';
  end if;
  if nullif(trim(coalesce(_reason, '')), '') is null then raise exception 'Give a reason'; end if;
  if _kind = 'buyback_fee' then
    select fee_ugx into _fee from public.buyback_matches where id = _target_id and status = 'settled';
  else
    select fee_ugx into _fee from public.listing_offers where id = _target_id and status = 'accepted';
  end if;
  if _fee is null then raise exception 'Completed transaction not found'; end if;
  if public._trade_reversed(_target_id) then raise exception 'That trade has been reversed'; end if;
  if _kind = 'marketplace_trade' then
    _amount_ugx := 0;
  elsif _amount_ugx is null or _amount_ugx <= 0 or _amount_ugx > _fee - public._fee_refunded(_target_id) then
    raise exception 'Enter an amount up to the % UGX of fee not yet refunded', _fee - public._fee_refunded(_target_id);
  end if;
  if exists (select 1 from public.reversal_requests where target_id = _target_id and status = 'pending') then
    raise exception 'This transaction already has a request waiting';
  end if;
  insert into public.reversal_requests (kind, target_id, amount_ugx, reason, requested_by)
  values (_kind, _target_id, _amount_ugx, trim(_reason), auth.uid()) returning id into _id;
  return _id;
end;
$$;

create function public._apply_trade_reversal(_request uuid, _offer uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _o public.listing_offers;
  _l public.marketplace_listings;
  _buyer_w uuid;
  _seller_w uuid;
  _fee_acct uuid := public._system_account('fee_revenue');
  _refunded bigint := public._fee_refunded(_offer);
  _seller_back bigint;
  _buyer_back bigint;
  _entry uuid;
  r record;
begin
  select * into _o from public.listing_offers where id = _offer for update;
  select * into _l from public.marketplace_listings where id = _o.listing_id;
  _buyer_w := public._wallet_account(_o.buyer_id);
  _seller_w := public._wallet_account(_o.seller_id);
  perform 1 from public.money_accounts where id in (_buyer_w, _seller_w) order by id for update;
  perform public._lock_stock(_l.hub_id, _l.commodity_id);

  -- A fee already refunded to the buyer comes off what they get back; one refunded to the
  -- seller is taken back from the seller.
  _seller_back := _o.net_ugx + case when _o.total_ugx = _o.gross_ugx then _refunded else 0 end;
  _buyer_back := _o.total_ugx - case when _o.total_ugx > _o.gross_ugx then _refunded else 0 end;
  if public._account_balance(_seller_w) < _seller_back then
    raise exception 'The seller''s wallet no longer covers % UGX', _seller_back;
  end if;

  for r in
    select lot_id, sum(grams)::bigint as grams from public.lot_movements
     where journal_entry_id = _o.journal_entry_id and movement_type = 'market_buy'
     group by lot_id
  loop
    if coalesce((select sum(grams) from public.lot_balances
                  where lot_id = r.lot_id and owner_kind = 'investor' and owner_id = _o.buyer_id
                    and state = 'available'), 0) < r.grams then
      raise exception 'The buyer no longer has all of this produce available';
    end if;
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, created_by)
    values
      (r.lot_id, _request, 'investor', _o.buyer_id, 'available', -r.grams, 'reversal', _request::text, auth.uid()),
      (r.lot_id, _request, 'investor', _o.seller_id, 'available', r.grams, 'reversal', _request::text, auth.uid());
  end loop;

  if exists (select 1 from public.lot_cost_movements m join public.lot_costs c on c.id = m.lot_cost_id
              where c.journal_entry_id = _o.journal_entry_id and c.investor_id = _o.buyer_id) then
    raise exception 'The buyer has already used some of this produce';
  end if;

  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by, reverses_entry_id)
  values ('reversal', 'RV-' || upper(substr(_request::text, 1, 8)), 'reversal:' || _request,
          'Marketplace trade reversed', auth.uid(), _o.journal_entry_id)
  returning id into _entry;
  insert into public.journal_lines (entry_id, account_id, debit, credit)
  select _entry, v.account, v.debit, v.credit
    from (values (_buyer_w, 0::bigint, _buyer_back), (_seller_w, _seller_back, 0::bigint),
                 (_fee_acct, _o.fee_ugx - _refunded, 0::bigint)) as v(account, debit, credit)
   where v.debit + v.credit > 0;

  insert into public.lot_cost_movements
    (lot_cost_id, lot_id, investor_id, commodity_id, movement_type, grams, cost_ugx, journal_entry_id, reference)
  select c.id, c.lot_id, c.investor_id, c.commodity_id, 'reversal', c.grams_acquired, c.cost_ugx, _entry, _request::text
    from public.lot_costs c
   where c.journal_entry_id = _o.journal_entry_id and c.investor_id = _o.buyer_id;

  -- Give the seller back the cost that the sale released, at the same price per kg.
  insert into public.lot_costs
    (lot_id, commodity_id, investor_id, journal_entry_id, grams_acquired, cost_ugx_per_kg, cost_ugx, acquired_at, cost_source)
  select m.lot_id, m.commodity_id, m.investor_id, _entry, m.grams, c.cost_ugx_per_kg,
         (m.grams * c.cost_ugx_per_kg + 500) / 1000, c.acquired_at, c.cost_source
    from public.lot_cost_movements m join public.lot_costs c on c.id = m.lot_cost_id
   where m.journal_entry_id = _o.journal_entry_id and m.investor_id = _o.seller_id
     and (m.grams * c.cost_ugx_per_kg + 500) / 1000 > 0;
  return _entry;
end;
$$;
revoke execute on function public._apply_trade_reversal(uuid, uuid) from public, anon, authenticated;

create function public.review_reversal(_request_id uuid, _approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  _r public.reversal_requests;
  _payer uuid;
  _fee bigint;
  _entry uuid;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can decide a refund or reversal' using errcode = 'insufficient_privilege';
  end if;
  select * into _r from public.reversal_requests where id = _request_id for update;
  if not found or _r.status <> 'pending' then raise exception 'This request is not waiting for a decision'; end if;

  if _approve then
    if _r.requested_by = auth.uid() then
      raise exception 'A different admin must approve this' using errcode = 'insufficient_privilege';
    end if;
    if _r.kind = 'marketplace_trade' then
      _entry := public._apply_trade_reversal(_r.id, _r.target_id);
    else
      if _r.kind = 'buyback_fee' then
        select q.investor_id, m.fee_ugx into _payer, _fee from public.buyback_matches m
          join public.buyback_requests q on q.id = m.request_id where m.id = _r.target_id;
      else
        select case when total_ugx > gross_ugx then buyer_id else seller_id end, fee_ugx into _payer, _fee
          from public.listing_offers where id = _r.target_id for update;
      end if;
      if public._trade_reversed(_r.target_id) or _r.amount_ugx > _fee - public._fee_refunded(_r.target_id) then
        raise exception 'The transaction changed since this request. Cancel it and request again.';
      end if;
      insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
      values ('adjustment', 'RF-' || upper(substr(_r.id::text, 1, 8)), 'fee-refund:' || _r.id, 'Fee refund', auth.uid())
      returning id into _entry;
      insert into public.journal_lines (entry_id, account_id, debit, credit) values
        (_entry, public._system_account('fee_revenue'), _r.amount_ugx, 0),
        (_entry, public._wallet_account(_payer), 0, _r.amount_ugx);
    end if;
  end if;

  update public.reversal_requests
     set status = case when _approve then 'approved' else 'cancelled' end,
         decided_by = auth.uid(), decided_at = now(), journal_entry_id = _entry
   where id = _r.id;
end;
$$;

-- Completed transactions, with any request waiting on each.
create function public.list_reversible_transactions()
returns table (kind text, target_id uuid, completed_at timestamptz, parties text, gross_ugx bigint,
  fee_ugx bigint, fee_refunded_ugx bigint, reversed boolean,
  request_id uuid, request_kind text, request_amount_ugx bigint, request_reason text, requested_by uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._assert_can_report();
  return query
  with t as (
    select 'marketplace'::text as kind, o.id, o.decided_at as at,
           coalesce(s.full_name, s.email) || ' → ' || coalesce(b.full_name, b.email) as parties, o.gross_ugx, o.fee_ugx
      from public.listing_offers o
      join public.profiles s on s.id = o.seller_id join public.profiles b on b.id = o.buyer_id
     where o.status = 'accepted'
    union all
    select 'buyback', m.id, m.settled_at, coalesce(p.full_name, p.email) || ' → Luba', m.gross_ugx, m.fee_ugx
      from public.buyback_matches m join public.buyback_requests q on q.id = m.request_id
      join public.profiles p on p.id = q.investor_id
     where m.status = 'settled'
  )
  select t.kind, t.id, t.at, t.parties, t.gross_ugx, t.fee_ugx, public._fee_refunded(t.id), public._trade_reversed(t.id),
         r.id, r.kind, r.amount_ugx, r.reason, r.requested_by
    from t left join public.reversal_requests r on r.target_id = t.id and r.status = 'pending'
   order by (r.id is null), t.at desc
   limit 500;
end;
$$;

revoke execute on function public.request_reversal(text, uuid, text, bigint),
  public.review_reversal(uuid, boolean), public.list_reversible_transactions() from public, anon;
grant execute on function public.request_reversal(text, uuid, text, bigint),
  public.review_reversal(uuid, boolean), public.list_reversible_transactions() to authenticated;

-- Reports show fee revenue net of refunds and leave out reversed trades.
create or replace function public.report_marketplace_trades(_from date, _to date)
returns table (
  offer_id uuid, traded_at timestamptz, reference text, commodity text, hub text,
  seller text, buyer text, grams bigint, price_per_kg bigint, gross_ugx bigint,
  fee_ugx bigint, fee_payer text, buyer_paid_ugx bigint, seller_received_ugx bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select o.id, o.decided_at, e.reference, c.name, h.name,
         coalesce(nullif(trim(s.full_name), ''), s.email), coalesce(nullif(trim(b.full_name), ''), b.email),
         o.grams, o.price_per_kg, o.gross_ugx, o.fee_ugx - public._fee_refunded(o.id), o.fee_payer, o.total_ugx, o.net_ugx
    from public.listing_offers o
    join public.marketplace_listings l on l.id = o.listing_id
    join public.journal_entries e on e.id = o.journal_entry_id
    join public.commodities c on c.id = l.commodity_id
    join public.hubs h on h.id = l.hub_id
    join public.profiles s on s.id = o.seller_id
    join public.profiles b on b.id = o.buyer_id
   where o.status = 'accepted' and not public._trade_reversed(o.id) and o.decided_at <@ _w
   order by o.decided_at desc;
end;
$$;

-- One row per offer Luba made, plus requests not yet priced. A row is dated by its latest step.
create or replace function public.report_buybacks(_from date, _to date)
returns table (
  request_id uuid, match_id uuid, activity_at timestamptz, status text, investor text,
  commodity text, hub text, grams bigint, price_per_kg bigint, gross_ugx bigint,
  fee_ugx bigint, net_ugx bigint, funded boolean, due_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _w tstzrange := public._report_window(_from, _to);
begin
  perform public._assert_can_report();
  return query
  select r.id, m.id, coalesce(m.settled_at, m.expired_at, m.reserved_at, r.created_at),
         coalesce(m.status::text, r.status::text), coalesce(nullif(trim(p.full_name), ''), p.email),
         c.name, h.name, coalesce(m.grams, r.grams), coalesce(m.price_per_kg, r.asking_price_per_kg),
         m.gross_ugx, m.fee_ugx - public._fee_refunded(m.id), m.net_ugx, m.funded, m.due_at
    from public.buyback_requests r
    left join public.buyback_matches m on m.request_id = r.id
    join public.profiles p on p.id = r.investor_id
    join public.commodities c on c.id = r.commodity_id
    join public.hubs h on h.id = r.hub_id
   where coalesce(m.settled_at, m.expired_at, m.reserved_at, r.created_at) <@ _w
   order by 3 desc;
end;
$$;

