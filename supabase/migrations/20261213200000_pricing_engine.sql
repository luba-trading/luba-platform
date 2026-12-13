-- Pricing engine (Workstream 4)
-- -----------------------------
-- Commercial pricing channels, configurable margins, quantity tiers,
-- and agreement-specific rules.

create table if not exists public.pricing_rules (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('investor_retail','bulk_buyer','farmer_purchase','export','institutional','other')),
  commodity_id uuid references public.commodities(id) on delete restrict,
  farmer_id uuid references public.farmers(id) on delete restrict, -- agreement-specific (optional)
  counterparty_label text, -- agreement-specific label (buyer/contract name)
  min_quantity_kg numeric(14,3) not null default 0 check (min_quantity_kg >= 0),
  max_quantity_kg numeric(14,3) check (max_quantity_kg is null or max_quantity_kg >= min_quantity_kg),
  pricing_mode text not null check (pricing_mode in ('fixed_price','margin_percent','margin_flat','discount_percent')),
  fixed_price_per_kg_ugx bigint check (fixed_price_per_kg_ugx is null or fixed_price_per_kg_ugx > 0),
  margin_percent numeric(10,4) check (margin_percent is null or margin_percent >= -100),
  margin_flat_ugx bigint,
  discount_percent numeric(10,4) check (discount_percent is null or (discount_percent >= 0 and discount_percent <= 100)),
  basis text check (basis in ('buy_price','sell_price','farmer_price')),
  priority integer not null default 100,
  is_active boolean not null default true,
  effective_from date not null default (now() at time zone 'Africa/Kampala')::date,
  effective_to date,
  note text,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pricing_rules_mode_fields check (
    (pricing_mode = 'fixed_price' and fixed_price_per_kg_ugx is not null)
    or (pricing_mode = 'margin_percent' and margin_percent is not null and basis in ('buy_price','sell_price','farmer_price'))
    or (pricing_mode = 'margin_flat' and margin_flat_ugx is not null and basis in ('buy_price','sell_price','farmer_price'))
    or (pricing_mode = 'discount_percent' and discount_percent is not null and basis in ('buy_price','sell_price','farmer_price'))
  ),
  constraint pricing_rules_effective_range check (effective_to is null or effective_to >= effective_from)
);

alter table public.pricing_rules enable row level security;
drop policy if exists pricing_rules_select on public.pricing_rules;
create policy pricing_rules_select on public.pricing_rules
  for select to authenticated using (public.is_admin() or public.can_read_all() or public.has_role('hub_manager'));
drop policy if exists pricing_rules_no_write on public.pricing_rules;
create policy pricing_rules_no_write on public.pricing_rules
  for all to authenticated using (false) with check (false);

revoke all on public.pricing_rules from anon, authenticated;
grant select on public.pricing_rules to authenticated;

create index if not exists pricing_rules_lookup_idx
  on public.pricing_rules(channel, commodity_id, is_active, priority, min_quantity_kg);

drop trigger if exists trg_audit_pricing_rules on public.pricing_rules;
create trigger trg_audit_pricing_rules after insert or update or delete on public.pricing_rules
  for each row execute function public.audit_row_change();

create or replace function public.upsert_pricing_rule(
  _id uuid default null,
  _channel text default 'bulk_buyer',
  _commodity_id uuid default null,
  _farmer_id uuid default null,
  _counterparty_label text default null,
  _min_quantity_kg numeric default 0,
  _max_quantity_kg numeric default null,
  _pricing_mode text default 'fixed_price',
  _fixed_price_per_kg_ugx bigint default null,
  _margin_percent numeric default null,
  _margin_flat_ugx bigint default null,
  _discount_percent numeric default null,
  _basis text default null,
  _priority integer default 100,
  _is_active boolean default true,
  _effective_from date default null,
  _effective_to date default null,
  _note text default null
) returns public.pricing_rules
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _row public.pricing_rules;
  _from date := coalesce(_effective_from, (now() at time zone 'Africa/Kampala')::date);
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can manage pricing rules' using errcode = 'insufficient_privilege';
  end if;
  if _id is null then
    insert into public.pricing_rules (
      channel, commodity_id, farmer_id, counterparty_label, min_quantity_kg, max_quantity_kg,
      pricing_mode, fixed_price_per_kg_ugx, margin_percent, margin_flat_ugx, discount_percent,
      basis, priority, is_active, effective_from, effective_to, note, created_by
    ) values (
      _channel, _commodity_id, _farmer_id, nullif(trim(coalesce(_counterparty_label,'')),''),
      coalesce(_min_quantity_kg,0), _max_quantity_kg,
      _pricing_mode, _fixed_price_per_kg_ugx, _margin_percent, _margin_flat_ugx, _discount_percent,
      _basis, coalesce(_priority,100), coalesce(_is_active,true), _from, _effective_to,
      nullif(trim(coalesce(_note,'')),''),
      _me
    ) returning * into _row;
  else
    update public.pricing_rules set
      channel = _channel,
      commodity_id = _commodity_id,
      farmer_id = _farmer_id,
      counterparty_label = nullif(trim(coalesce(_counterparty_label,'')),''),
      min_quantity_kg = coalesce(_min_quantity_kg,0),
      max_quantity_kg = _max_quantity_kg,
      pricing_mode = _pricing_mode,
      fixed_price_per_kg_ugx = _fixed_price_per_kg_ugx,
      margin_percent = _margin_percent,
      margin_flat_ugx = _margin_flat_ugx,
      discount_percent = _discount_percent,
      basis = _basis,
      priority = coalesce(_priority,100),
      is_active = coalesce(_is_active,true),
      effective_from = _from,
      effective_to = _effective_to,
      note = nullif(trim(coalesce(_note,'')),''),
      updated_at = now()
    where id = _id
    returning * into _row;
    if not found then raise exception 'Pricing rule not found'; end if;
  end if;
  return _row;
end;
$$;

revoke all on function public.upsert_pricing_rule(uuid,text,uuid,uuid,text,numeric,numeric,text,bigint,numeric,bigint,numeric,text,integer,boolean,date,date,text) from public, anon, authenticated;
grant execute on function public.upsert_pricing_rule(uuid,text,uuid,uuid,text,numeric,numeric,text,bigint,numeric,bigint,numeric,text,integer,boolean,date,date,text) to authenticated;

-- Resolve a price quote for a channel/commodity/quantity.
create or replace function public.quote_commodity_price(
  _channel text,
  _commodity_id uuid,
  _quantity_kg numeric default 1,
  _farmer_id uuid default null
) returns table (
  rule_id uuid,
  channel text,
  commodity_id uuid,
  commodity_name text,
  quantity_kg numeric,
  resolved_price_per_kg_ugx bigint,
  pricing_mode text,
  basis text,
  basis_price_per_kg_ugx bigint,
  rule_note text,
  counterparty_label text
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _rule public.pricing_rules;
  _buy bigint;
  _sell bigint;
  _farmer bigint;
  _basis_price bigint;
  _resolved bigint;
  _today date := (now() at time zone 'Africa/Kampala')::date;
  _cname text;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _commodity_id is null then raise exception 'Commodity is required'; end if;
  if _quantity_kg is null or _quantity_kg <= 0 then raise exception 'Quantity must be greater than zero'; end if;

  select c.name into _cname from public.commodities c where c.id = _commodity_id;
  if _cname is null then raise exception 'Commodity not found'; end if;

  select cp.buy_price_per_kg_ugx, cp.sell_price_per_kg_ugx, cp.farmer_price_per_kg_ugx
    into _buy, _sell, _farmer
  from public.current_prices cp
  where cp.commodity_id = _commodity_id
  limit 1;

  select r.* into _rule
  from public.pricing_rules r
  where r.is_active = true
    and r.channel = _channel
    and (r.commodity_id is null or r.commodity_id = _commodity_id)
    and (r.farmer_id is null or r.farmer_id = _farmer_id)
    and r.min_quantity_kg <= _quantity_kg
    and (r.max_quantity_kg is null or r.max_quantity_kg >= _quantity_kg)
    and r.effective_from <= _today
    and (r.effective_to is null or r.effective_to >= _today)
  order by
    (r.farmer_id is not null) desc,
    (r.commodity_id is not null) desc,
    (r.counterparty_label is not null) desc,
    r.priority asc,
    r.min_quantity_kg desc,
    r.created_at desc
  limit 1;

  if not found then
    -- No rule: fall back to sell price for commercial channels, buy for farmer purchase.
    if _channel = 'farmer_purchase' then
      _resolved := _farmer;
      _basis_price := _farmer;
    elsif _channel = 'investor_retail' then
      _resolved := _buy;
      _basis_price := _buy;
    else
      _resolved := _sell;
      _basis_price := _sell;
    end if;

    return query select
      null::uuid, _channel, _commodity_id, _cname, _quantity_kg,
      _resolved, 'fallback'::text,
      case when _channel = 'farmer_purchase' then 'farmer_price' when _channel = 'investor_retail' then 'buy_price' else 'sell_price' end,
      _basis_price, null::text, null::text;
    return;
  end if;

  _basis_price := case _rule.basis
    when 'buy_price' then _buy
    when 'sell_price' then _sell
    when 'farmer_price' then _farmer
    else null
  end;

  _resolved := case _rule.pricing_mode
    when 'fixed_price' then _rule.fixed_price_per_kg_ugx
    when 'margin_percent' then case when _basis_price is null then null else round(_basis_price * (1 + (_rule.margin_percent / 100.0)))::bigint end
    when 'margin_flat' then case when _basis_price is null then null else (_basis_price + _rule.margin_flat_ugx)::bigint end
    when 'discount_percent' then case when _basis_price is null then null else round(_basis_price * (1 - (_rule.discount_percent / 100.0)))::bigint end
    else null
  end;

  return query select
    _rule.id, _rule.channel, _commodity_id, _cname, _quantity_kg,
    _resolved, _rule.pricing_mode, _rule.basis, _basis_price, _rule.note, _rule.counterparty_label;
end;
$$;

revoke all on function public.quote_commodity_price(text,uuid,numeric,uuid) from public, anon, authenticated;
grant execute on function public.quote_commodity_price(text,uuid,numeric,uuid) to authenticated;

create or replace function public.list_pricing_rules(_channel text default null, _commodity_id uuid default null)
returns table (
  id uuid,
  channel text,
  commodity_id uuid,
  commodity_name text,
  farmer_id uuid,
  farmer_name text,
  counterparty_label text,
  min_quantity_kg numeric,
  max_quantity_kg numeric,
  pricing_mode text,
  fixed_price_per_kg_ugx bigint,
  margin_percent numeric,
  margin_flat_ugx bigint,
  discount_percent numeric,
  basis text,
  priority integer,
  is_active boolean,
  effective_from date,
  effective_to date,
  note text,
  created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.channel, r.commodity_id, c.name, r.farmer_id, f.full_name, r.counterparty_label,
         r.min_quantity_kg, r.max_quantity_kg, r.pricing_mode, r.fixed_price_per_kg_ugx,
         r.margin_percent, r.margin_flat_ugx, r.discount_percent, r.basis, r.priority, r.is_active,
         r.effective_from, r.effective_to, r.note, r.created_at
  from public.pricing_rules r
  left join public.commodities c on c.id = r.commodity_id
  left join public.farmers f on f.id = r.farmer_id
  where (public.is_admin() or public.can_read_all() or public.has_role('hub_manager'))
    and (_channel is null or r.channel = _channel)
    and (_commodity_id is null or r.commodity_id = _commodity_id)
  order by r.channel, c.name nulls first, r.priority asc, r.min_quantity_kg asc, r.created_at desc;
$$;

revoke all on function public.list_pricing_rules(text,uuid) from public, anon, authenticated;
grant execute on function public.list_pricing_rules(text,uuid) to authenticated;
