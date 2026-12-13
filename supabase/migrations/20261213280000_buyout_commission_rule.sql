-- Buy-out commission/charge rule (atomic with buyout)
-- ---------------------------------------------------
-- Allows an optional commission percentage to be applied atomically when
-- buying produce out of consignment. The commission is posted as a
-- settlement deduction (farmer payable down, fee revenue up) and recorded
-- as a farmer_settlement_adjustment so it appears in statements.

drop function if exists public.buy_out_consignment(uuid, bigint, text);
drop function if exists public.buy_out_consignment(uuid, bigint, text, numeric, text);

create or replace function public.buy_out_consignment(
  _lot_id uuid,
  _grams  bigint,
  _note   text default null,
  _commission_percent numeric default 0,
  _commission_note text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  _me         uuid := auth.uid();
  _lot        public.stock_lots;
  _price      bigint;
  _acct       uuid;
  _amount     bigint;
  _left       bigint;
  _entry      uuid;
  _group      uuid := gen_random_uuid();
  _commission bigint := 0;
  _c_entry    uuid;
  _c_note     text;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can buy produce out of consignment'
      using errcode = 'insufficient_privilege';
  end if;

  select * into _lot from public.stock_lots where id = _lot_id for update;
  if not found then
    raise exception 'Lot not found';
  end if;
  if _lot.arrangement <> 'consignment' then
    raise exception 'Only consignment produce can be bought out';
  end if;
  if _grams is null or _grams <= 0 then
    raise exception 'Enter a positive quantity';
  end if;
  if _commission_percent is null or _commission_percent < 0 or _commission_percent > 100 then
    raise exception 'Commission percent must be between 0 and 100';
  end if;

  select coalesce(fp.price_per_kg_ugx, _lot.farmer_price_per_kg_ugx) into _price
  from (select 1) x
  left join public.farmer_lot_prices fp on fp.lot_id = _lot.id;
  if _price is null then
    raise exception 'This lot has no agreed price — agree one before buying the produce';
  end if;

  perform public._lock_stock(_lot.hub_id, _lot.commodity_id);

  _left := public._transfer_ownership(_lot.hub_id, _lot.commodity_id, _grams,
             'farmer', _lot.farmer_id, 'luba', null, 'trade_buy', null,
             'buyout:' || _lot.id::text);
  if _left > 0 then
    raise exception 'The farmer does not hold that much in this lot (% g short)', _left;
  end if;

  _amount := (_grams * _price + 500) / 1000;
  _acct   := public._farmer_account(_lot.farmer_id);

  -- One entry per buy-out, keyed on the stock movement group rather than on the
  -- lot: the same lot can legitimately be bought out more than once — half now,
  -- half after the next delivery — and keying on the lot would refuse the second.
  insert into public.journal_entries (entry_type, reference, idempotency_key, memo, created_by)
  values ('adjustment', 'buyout:' || _lot.id::text, 'buyout:' || _group::text,
          'Bought ' || (trim(to_char(_grams / 1000.0, 'FM9999999990.###'))) || ' kg out of consignment from '
            || (select full_name from public.farmers where id = _lot.farmer_id), _me)
  returning id into _entry;

  -- Stock arrives on the platform's books at the price it owes the farmer, and
  -- the same amount becomes a debt to them. Balanced, and the cost basis of the
  -- produce is the price actually agreed rather than a later market guess.
  insert into public.journal_lines (entry_id, account_id, debit, credit) values
    (_entry, public._system_account('platform_trading'), _amount, 0),
    (_entry, _acct, 0, _amount);

  insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (_me, 'INSERT', 'consignment_buyout', _lot.id::text,
          jsonb_build_object('grams', _grams, 'price_per_kg', _price,
                             'amount_ugx', _amount, 'note', nullif(trim(_note), ''),
                             'commission_percent', _commission_percent));

  -- Optional commission/handling charge: reduces the farmer payable and records
  -- as a settlement adjustment so statements show the deduction.
  if coalesce(_commission_percent, 0) > 0 then
    _commission := round(_amount * _commission_percent / 100.0)::bigint;
    if _commission > 0 then
      _c_note := coalesce(nullif(trim(coalesce(_commission_note,'')), ''),
                  'Buyout commission (' || trim(to_char(_commission_percent, 'FM999990.####')) || '%)');
      insert into public.journal_entries (entry_type, reference, memo, created_by)
      values ('adjustment', 'buyout-commission:' || _lot.id::text, _c_note, _me)
      returning id into _c_entry;

      insert into public.journal_lines (entry_id, account_id, debit, credit) values
        (_c_entry, _acct, _commission, 0),
        (_c_entry, public._system_account('fee_revenue'), 0, _commission);

      insert into public.farmer_settlement_adjustments (
        farmer_id, lot_id, hub_id, kind, direction, amount_ugx, description, reference, created_by, journal_entry_id
      ) values (
        _lot.farmer_id, _lot.id, _lot.hub_id, 'commission', 'deduction', _commission,
        _c_note, 'buyout:' || _group::text, _me, _c_entry
      );
    end if;
  end if;

  return _entry;
end;
$$;

revoke execute on function public.buy_out_consignment(uuid, bigint, text, numeric, text) from public, anon;
grant  execute on function public.buy_out_consignment(uuid, bigint, text, numeric, text) to authenticated;
