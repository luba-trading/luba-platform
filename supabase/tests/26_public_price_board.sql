-- What a visitor who is not signed in can learn about prices.
begin;

insert into public.commodities (code, name, is_active) values ('TCOF', 'Test coffee', true), ('TOFF', 'Test closed', false);
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, farmer_price_per_kg_ugx, published_at)
select id, 1000, 900, 700, now() - interval '12 hours' from public.commodities where code in ('TCOF', 'TOFF');
insert into public.commodity_prices (commodity_id, buy_price_per_kg_ugx, sell_price_per_kg_ugx, farmer_price_per_kg_ugx)
select id, 1100, 950, 700 from public.commodities where code = 'TCOF';

set local role anon;

select tests.eq((select count(*) from public.public_price_board() where code = 'TCOF')::int, 1, 'one row per commodity');
select tests.eq((select buy_price_per_kg_ugx from public.public_price_board() where code = 'TCOF'), 1100::bigint, 'latest price');
select tests.eq((select previous_buy_price_per_kg_ugx from public.public_price_board() where code = 'TCOF'), 1000::bigint, 'previous price');
select tests.eq((select count(*) from public.public_price_board() where code = 'TOFF')::int, 0, 'closed commodities are not shown');

reset role;
rollback;
