-- The price board on the public landing page. Visitors are not signed in, and
-- `anon` has no access to any table or view, so this one function is the whole
-- of what they can see: investor buy and sell prices for commodities open for
-- trading. The farmer price, notes and publisher stay private.
create or replace function public.public_price_board()
returns table (
  code text,
  name text,
  buy_price_per_kg_ugx bigint,
  sell_price_per_kg_ugx bigint,
  previous_buy_price_per_kg_ugx bigint,
  published_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select c.code, c.name, p.buy_price_per_kg_ugx, p.sell_price_per_kg_ugx, prev.buy_price_per_kg_ugx, p.published_at
  from public.commodities c
  join lateral (
    select * from public.commodity_prices x
    where x.commodity_id = c.id order by x.published_at desc, x.id desc limit 1
  ) p on true
  left join lateral (
    select x.buy_price_per_kg_ugx from public.commodity_prices x
    where x.commodity_id = c.id order by x.published_at desc, x.id desc offset 1 limit 1
  ) prev on true
  where c.is_active
  order by c.name
$$;

revoke all on function public.public_price_board() from public;
grant execute on function public.public_price_board() to anon, authenticated;
