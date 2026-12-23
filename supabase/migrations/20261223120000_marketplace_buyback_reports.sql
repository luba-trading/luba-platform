-- Admin and auditor reports for marketplace trades and buy-backs. Read-only.

create function public.report_marketplace_trades(_from date, _to date)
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
         o.grams, o.price_per_kg, o.gross_ugx, o.fee_ugx, o.fee_payer, o.total_ugx, o.net_ugx
    from public.listing_offers o
    join public.marketplace_listings l on l.id = o.listing_id
    join public.journal_entries e on e.id = o.journal_entry_id
    join public.commodities c on c.id = l.commodity_id
    join public.hubs h on h.id = l.hub_id
    join public.profiles s on s.id = o.seller_id
    join public.profiles b on b.id = o.buyer_id
   where o.status = 'accepted' and o.decided_at <@ _w
   order by o.decided_at desc;
end;
$$;

-- One row per offer Luba made, plus requests not yet priced. A row is dated by its latest step.
create function public.report_buybacks(_from date, _to date)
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
         m.gross_ugx, m.fee_ugx, m.net_ugx, m.funded, m.due_at
    from public.buyback_requests r
    left join public.buyback_matches m on m.request_id = r.id
    join public.profiles p on p.id = r.investor_id
    join public.commodities c on c.id = r.commodity_id
    join public.hubs h on h.id = r.hub_id
   where coalesce(m.settled_at, m.expired_at, m.reserved_at, r.created_at) <@ _w
   order by 3 desc;
end;
$$;

revoke execute on function public.report_marketplace_trades(date, date), public.report_buybacks(date, date)
  from public, anon;
grant execute on function public.report_marketplace_trades(date, date), public.report_buybacks(date, date)
  to authenticated;
