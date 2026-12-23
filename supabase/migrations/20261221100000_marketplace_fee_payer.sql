-- =====================================================================
-- Who pays Luba's marketplace fee: Luba chooses, in Settings
-- =====================================================================
-- Until now the fee was always charged to the buyer on top of the price
-- (20261211242200). docs/BUSINESS_DECISIONS.md section 6.6 says the fee-bearing
-- party must be configurable and that the arrangement must be kept on each completed
-- transaction. This does both.
--
--   buyer  : the buyer pays price + fee, the seller receives the price in full
--            (the behaviour so far, and still the default).
--   seller : the buyer pays the price, the seller receives price - fee.
--
-- Either way Luba's fee revenue is the same three-line journal entry, so
-- accept_listing_offer() does not change: it already debits `total_ugx` from the buyer,
-- credits `net_ugx` to the seller and the fee to fee_revenue, and those three numbers
-- are now worked out by make_listing_offer() according to the setting.
--
-- The setting is read when the offer is made and stored on the offer (`fee_payer`),
-- so changing it never alters an offer that is already waiting and a finished trade
-- always shows the arrangement it ran under. Both parties see the fee and who bears
-- it before they commit. "Both share it" (section 6.6) is deliberately not built: it
-- needs a split percentage nobody has agreed.

-- ---------------------------------------------------------------------
-- 1. The setting
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column marketplace_fee_payer text not null default 'buyer'
    check (marketplace_fee_payer in ('buyer', 'seller'));
comment on column public.platform_settings.marketplace_fee_payer is
  'Who bears Luba''s marketplace fee: buyer (on top of the price) or seller (taken from the price). Copied onto each offer when it is made.';

-- ---------------------------------------------------------------------
-- 2. Kept on every offer
-- ---------------------------------------------------------------------
-- Existing offers were all buyer-pays, which is what the default records.
alter table public.listing_offers
  add column fee_payer text not null default 'buyer'
    check (fee_payer in ('buyer', 'seller'));

alter table public.listing_offers drop constraint offer_adds_up;
alter table public.listing_offers add constraint offer_adds_up check (
  (fee_payer = 'buyer'  and total_ugx = gross_ugx + fee_ugx and net_ugx = gross_ugx)
  or
  (fee_payer = 'seller' and total_ugx = gross_ugx and net_ugx = gross_ugx - fee_ugx)
);

-- ---------------------------------------------------------------------
-- 3. The settings write path knows the new key
-- ---------------------------------------------------------------------
create or replace function public.update_platform_settings(
  _changes jsonb,
  _note    text default null
) returns public.platform_settings
language plpgsql security definer set search_path = '' as $$
declare
  _allowed constant text[] := array[
    'trade_fee_ugx', 'quote_ttl_seconds', 'min_trade_grams',
    'buying_enabled', 'selling_enabled', 'price_window_minutes',
    'withdrawals_enabled', 'withdrawal_fee_ugx', 'withdrawal_min_ugx',
    'withdrawal_max_ugx', 'withdrawal_second_approval_ugx',
    'payout_destination_cooldown_hours', 'payout_destination_max',
    'notification_max_attempts',
    'storage_loss_bps_per_month', 'storage_charges_enabled',
    'cost_release_policy', 'opening_cost_recorded',
    'buyback_fee_bps', 'buyback_conditional_max_days', 'buybacks_enabled',
    'marketplace_fee_bps', 'marketplace_fee_payer', 'marketplace_listing_days', 'marketplace_enabled',
    'momo_deposit_min_ugx', 'momo_deposit_max_ugx', 'momo_deposit_intent_minutes',
    'deposits_enabled',
    'referral_bonus_ugx'
  ];
  _key   text;
  _row   public.platform_settings;
begin
  if not public.is_admin() then
    raise exception 'Only a platform admin can change platform settings'
      using errcode = 'insufficient_privilege';
  end if;
  if _changes is null or _changes = '{}'::jsonb then
    raise exception 'No settings were given';
  end if;

  for _key in select jsonb_object_keys(_changes) loop
    if not (_key = any (_allowed)) then
      raise exception 'Unknown setting: %', _key using errcode = 'invalid_parameter_value';
    end if;
  end loop;

  perform set_config('luba.settings_note', coalesce(trim(_note), ''), true);

  execute format(
    'update public.platform_settings set %s, updated_at = now(), updated_by = auth.uid()'
    || ' where id returning *',
    (select string_agg(format('%I = (($1 ->> %L))::%s', k,
                             k,
                             (select format_type(a.atttypid, a.atttypmod)
                              from pg_attribute a
                              where a.attrelid = 'public.platform_settings'::regclass
                                and a.attname = k)),
                       ', ')
     from jsonb_object_keys(_changes) k)
  ) into _row using _changes;

  perform set_config('luba.settings_note', '', true);
  return _row;
end;
$$;
revoke execute on function public.update_platform_settings(jsonb, text) from public, anon;
grant  execute on function public.update_platform_settings(jsonb, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Making an offer applies it
-- ---------------------------------------------------------------------
create or replace function public.make_listing_offer(
  _listing_id   uuid,
  _grams        bigint,
  _price_per_kg bigint,
  _message      text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me     uuid := auth.uid();
  _l      public.marketplace_listings;
  _s      public.platform_settings;
  _id     uuid;
  _gross  bigint;
  _fee    bigint;
  _payer  text;
  _total  bigint;
  _net    bigint;
  _wallet bigint;
  _have   bigint;
begin
  perform public._assert_can_trade(_me);
  perform public._assert_not_restricted(_me, 'buying');

  select * into _s from public.platform_settings where id;
  if not coalesce(_s.marketplace_enabled, true) then
    raise exception 'The marketplace is not open at the moment';
  end if;
  if not coalesce(_s.buying_enabled, true) then
    raise exception 'Buying is not enabled at the moment';
  end if;

  select * into _l from public.marketplace_listings where id = _listing_id for update;
  if not found then
    raise exception 'Listing not found';
  end if;
  if _l.seller_id = _me then
    raise exception 'That is your own listing';
  end if;
  if _l.status not in ('active', 'offer_pending') then
    raise exception 'That listing is %', _l.status;
  end if;
  if _l.expires_at <= now() then
    raise exception 'That listing has expired';
  end if;
  if _grams is null or _grams <= 0 or _grams > _l.grams then
    raise exception 'You can offer for up to % g', _l.grams;
  end if;
  if _price_per_kg is null or _price_per_kg <= 0 then
    raise exception 'Give the price per kg you are offering';
  end if;

  _gross := (_grams * _price_per_kg + 500) / 1000;
  _fee   := (_gross * coalesce(_s.marketplace_fee_bps, 0) + 5000) / 10000;
  if _gross <= 0 then
    raise exception 'That comes to nothing';
  end if;

  -- Luba decides who bears the fee (Admin > Platform > Settings). It is read once, here,
  -- and kept on the offer, so changing the setting later never changes an offer that
  -- is already waiting, and every completed trade shows the arrangement it ran under.
  _payer := coalesce(_s.marketplace_fee_payer, 'buyer');
  _total := case when _payer = 'buyer' then _gross + _fee else _gross end;
  _net   := case when _payer = 'buyer' then _gross else _gross - _fee end;
  if _net <= 0 then
    raise exception 'That comes to nothing after the fee';
  end if;

  -- The buyer must hold at the same hub. The alternative is a collection, which
  -- moves grain and is a different thing with different risks.
  select coalesce(sum(grams), 0) into _have
    from public.lot_balances
   where owner_kind = 'investor' and owner_id = _me
     and hub_id = _l.hub_id and commodity_id = _l.commodity_id;
  if _have = 0 then
    raise exception 'You do not hold any % at %, so there is nowhere for this to arrive. Buy some from Luba there first, or collect it.',
      (select name from public.commodities where id = _l.commodity_id),
      (select name from public.hubs where id = _l.hub_id);
  end if;

  -- §8.6: payment is confirmed before ownership moves, so the money must be there
  -- when the offer is made and again when the seller accepts.
  _wallet := public._account_balance(public._wallet_account(_me));
  if _total > _wallet then
    raise exception 'That needs % and your wallet holds %', _total, greatest(_wallet, 0);
  end if;

  insert into public.listing_offers
    (listing_id, buyer_id, seller_id, grams, price_per_kg, gross_ugx, fee_ugx, fee_payer, total_ugx, net_ugx, message)
  values
    (_listing_id, _me, _l.seller_id, _grams, _price_per_kg, _gross, _fee, _payer, _total, _net,
     nullif(trim(_message), ''))
  returning id into _id;

  update public.marketplace_listings set status = 'offer_pending' where id = _listing_id;
  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. The readers say who bears the fee
-- ---------------------------------------------------------------------
-- The return types change, so the functions are dropped and made again.
drop function public.get_my_listings();
drop function public.get_my_offers();

create or replace function public.get_my_listings()
returns table (
  listing_id          uuid,
  commodity           text,
  hub                 text,
  grams               bigint,
  asking_price_per_kg bigint,
  status              public.listing_status,
  expires_at          timestamptz,
  created_at          timestamptz,
  offer_id            uuid,
  offer_buyer         text,
  offer_grams         bigint,
  offer_price_per_kg  bigint,
  offer_net_ugx       bigint,
  offer_status        public.listing_offer_status,
  offer_message       text,
  offer_fee_ugx       bigint,
  offer_fee_payer     text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select l.id, c.name, h.name, l.grams, l.asking_price_per_kg, l.status,
         l.expires_at, l.created_at,
         o.id, coalesce(nullif(trim(p.full_name), ''), 'An investor'),
         o.grams, o.price_per_kg, o.net_ugx, o.status, o.message,
         o.fee_ugx, o.fee_payer
  from public.marketplace_listings l
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  left join public.listing_offers o
    on o.listing_id = l.id and o.status in ('pending', 'accepted')
  left join public.profiles p on p.id = o.buyer_id
  where l.seller_id = _me
  order by l.created_at desc
  limit 100;
end;
$$;

create or replace function public.get_my_offers()
returns table (
  offer_id            uuid,
  listing_id          uuid,
  commodity           text,
  hub                 text,
  seller_name         text,
  grams               bigint,
  price_per_kg        bigint,
  gross_ugx           bigint,
  fee_ugx             bigint,
  total_ugx           bigint,
  status              public.listing_offer_status,
  listing_status      public.listing_status,
  message             text,
  created_at          timestamptz,
  fee_payer           text
)
language plpgsql stable security definer set search_path = '' as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;

  return query
  select o.id, l.id, c.name, h.name,
         coalesce(nullif(trim(p.full_name), ''), 'An investor'),
         o.grams, o.price_per_kg, o.gross_ugx, o.fee_ugx, o.total_ugx,
         o.status, l.status, o.message, o.created_at, o.fee_payer
  from public.listing_offers o
  join public.marketplace_listings l on l.id = o.listing_id
  join public.commodities c on c.id = l.commodity_id
  join public.hubs h on h.id = l.hub_id
  join public.profiles p on p.id = o.seller_id
  where o.buyer_id = _me
  order by o.created_at desc
  limit 100;
end;
$$;

revoke execute on function public.get_my_listings(), public.get_my_offers() from public, anon;
grant  execute on function public.get_my_listings(), public.get_my_offers() to authenticated;
