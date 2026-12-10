-- =====================================================================
-- Luba Commodity Trading Platform — 0005 Quote expiry fix
--
-- execute_trade_quote marked an expired quote 'expired' and then raised
-- an error, so the update was always rolled back and expired quotes
-- stayed 'open' forever (trades were still correctly refused, because
-- expires_at is checked on every attempt).
--
-- Fix: create_trade_quote now sweeps the caller's own stale open quotes
-- to 'expired' before issuing a new one. Investors always request a new
-- quote after an expiry, so their history becomes accurate at that
-- point. Same signature, so existing grants are kept.
-- =====================================================================

create or replace function public.create_trade_quote(
  _side public.trade_side, _commodity_id uuid, _hub_id uuid, _grams bigint
) returns public.trade_quotes
language plpgsql security definer set search_path = ''
as $$
declare
  _s     public.platform_settings;
  _price public.commodity_prices;
  _ppk   bigint;
  _gross bigint;
  _q     public.trade_quotes;
begin
  perform public._assert_can_trade(auth.uid());
  select * into _s from public.platform_settings;

  -- Persist expiry of this investor's stale quotes. (execute_trade_quote
  -- cannot do this itself: it raises on an expired quote, which rolls
  -- back any update it made in the same transaction.)
  update public.trade_quotes
     set status = 'expired'
   where investor_id = auth.uid() and status = 'open' and expires_at < now();

  if _side = 'buy' and not _s.buying_enabled then raise exception 'Buying is temporarily paused'; end if;
  if _side = 'sell' and not _s.selling_enabled then raise exception 'Selling is temporarily paused'; end if;
  if _grams is null or _grams < _s.min_trade_grams then
    raise exception 'Minimum trade is % kg', (_s.min_trade_grams / 1000.0);
  end if;
  if not exists (select 1 from public.commodities where id = _commodity_id and is_active) then
    raise exception 'This commodity is not available for trading';
  end if;
  if not exists (select 1 from public.hubs where id = _hub_id and is_active) then
    raise exception 'Hub not found or inactive';
  end if;

  select * into _price from public.commodity_prices
  where commodity_id = _commodity_id order by published_at desc, id desc limit 1;
  if not found then raise exception 'No price has been published for this commodity'; end if;

  if _side = 'buy' then
    if public._available_grams(_hub_id, _commodity_id) < _grams then
      raise exception 'Not enough stock available at this hub';
    end if;
    _ppk   := _price.buy_price_per_kg_ugx;
    _gross := (_ppk * _grams + 999) / 1000;           -- round up
  else
    if public._holding_grams(auth.uid(), _hub_id, _commodity_id) < _grams then
      raise exception 'You do not hold that much at this hub';
    end if;
    _ppk   := _price.sell_price_per_kg_ugx;
    _gross := (_ppk * _grams) / 1000;                 -- round down
    if _gross <= _s.trade_fee_ugx then
      raise exception 'Sale value must be more than the transaction fee';
    end if;
  end if;

  insert into public.trade_quotes (
    investor_id, side, commodity_id, hub_id, grams, price_id, price_per_kg_ugx,
    gross_ugx, fee_ugx, net_ugx, expires_at)
  values (
    auth.uid(), _side, _commodity_id, _hub_id, _grams, _price.id, _ppk,
    _gross, _s.trade_fee_ugx,
    case when _side = 'buy' then _gross + _s.trade_fee_ugx else _gross - _s.trade_fee_ugx end,
    now() + make_interval(secs => _s.quote_ttl_seconds))
  returning * into _q;

  return _q;
end;
$$;
