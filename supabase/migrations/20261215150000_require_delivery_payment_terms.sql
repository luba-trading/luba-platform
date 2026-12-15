-- All new deliveries require an explicit payment option. Existing lots are untouched.
-- The existing idempotency check runs first, so a retry returns the original lot.

create or replace function public.receive_delivery(
  _client_request_id    uuid,
  _hub_id               uuid,
  _commodity_id         uuid,
  _arrangement          public.supply_arrangement,
  _accepted_grams       bigint,
  _quarantined_grams    bigint default 0,
  _rejected_grams       bigint default 0,
  _farmer_id            uuid default null,
  _quality_grade        text default null,
  _rejection_reason     text default null,
  _farmer_price_per_kg  bigint default null,
  _reference            text default null,
  _agreement_reference  text default null,
  _payment_terms        text default null,   -- no longer accepted on its own: choose a payment option
  _quality_terms        text default null,
  _delivery_terms       text default null,
  _agreement_notes      text default null,
  _payment_term_id      uuid default null,
  _payment_other_text   text default null,   -- what "Other (specify)" means
  _other_settlement     text default null,   -- "Other" on an outright purchase: 'immediate' or 'credit'
  _other_due_date       date default null    -- "Other" on credit: when it falls due
) returns public.stock_lots
language plpgsql security definer set search_path = ''
as $$
declare
  _lot    public.stock_lots;
  _owner  public.stock_owner_kind;
  _group  uuid := gen_random_uuid();
  _hub    text;
  _com    text;
  _seq    int;
  _accepted    bigint := coalesce(_accepted_grams, 0);
  _quarantined bigint := coalesce(_quarantined_grams, 0);
  _rejected    bigint := coalesce(_rejected_grams, 0);
  _opt         public.agreement_term_options;
  _pay_label   text;
  _settlement  text;
  _credit_due  date;
begin
  if not (public.is_hub_manager_of(_hub_id) or public.is_admin()) then
    raise exception 'Not allowed to receive deliveries at this hub' using errcode = 'insufficient_privilege';
  end if;
  if _client_request_id is null then
    raise exception 'Missing request id';
  end if;

  perform public._lock_stock(_hub_id, _commodity_id);

  -- double tap / retry: return the lot already recorded
  select * into _lot from public.stock_lots
   where received_by = auth.uid() and client_request_id = _client_request_id;
  if found then
    return _lot;
  end if;

  select code into _hub from public.hubs where id = _hub_id and is_active;
  if not found then raise exception 'Hub not found or inactive'; end if;
  select code into _com from public.commodities where id = _commodity_id;
  if not found then raise exception 'Unknown commodity'; end if;

  if _accepted < 0 or _quarantined < 0 or _rejected < 0 or _accepted + _quarantined + _rejected = 0 then
    raise exception 'Enter the accepted, quarantined and rejected quantities';
  end if;
  if _rejected > 0 and coalesce(trim(_rejection_reason), '') = '' then
    raise exception 'Give a reason for the rejected quantity';
  end if;
  if _arrangement = 'consignment' and _farmer_id is null then
    raise exception 'A consignment must name the farmer who owns it';
  end if;
  if _farmer_id is not null and not exists (select 1 from public.farmers where id = _farmer_id) then
    raise exception 'The selected person is not registered as a farmer';
  end if;
  if _arrangement = 'consignment' and _farmer_price_per_kg is not null then
    raise exception 'Consignment stock has no purchase price; the farmer is paid from the sale';
  end if;
  if _farmer_price_per_kg is not null and _farmer_price_per_kg <= 0 then
    raise exception 'The farmer price must be positive';
  end if;

  -- Payment terms: the chosen option decides what happens next.
  if _payment_term_id is null then
    raise exception 'Choose the payment terms from the list';
  else
    select * into _opt from public.agreement_term_options
     where id = _payment_term_id and field = 'payment' and is_active;
    if not found then raise exception 'That payment term is not available'; end if;
    if _opt.arrangement is distinct from _arrangement then
      raise exception 'That payment term is not offered for this arrangement';
    end if;

    if _opt.is_other then
      if nullif(trim(coalesce(_payment_other_text, '')), '') is null then
        raise exception 'Describe the payment terms';
      end if;
      _pay_label := 'Other: ' || trim(_payment_other_text);
      if _arrangement = 'consignment' then
        _settlement := 'after_sale';
      else
        _settlement := _other_settlement;
        if _settlement is null or _settlement not in ('immediate', 'credit') then
          raise exception 'Say whether this purchase was paid now or is on credit';
        end if;
        _credit_due := _other_due_date;
      end if;
    else
      _pay_label := _opt.label;
      _settlement := _opt.settlement;
      if _settlement = 'credit' then
        _credit_due := (now() at time zone 'Africa/Kampala')::date + _opt.credit_days;
      end if;
    end if;

    if _settlement = 'credit' then
      if _farmer_id is null then raise exception 'Choose the farmer: credit is owed to a named farmer'; end if;
      if _farmer_price_per_kg is null then raise exception 'Enter the agreed price: credit is the quantity accepted times the price'; end if;
      if _accepted <= 0 then raise exception 'Nothing was accepted, so there is nothing to put on credit'; end if;
    end if;
  end if;

  -- HUB-COMMODITY-YYMMDD-NN, numbered per hub, commodity and Kampala day
  select count(*) + 1 into _seq from public.stock_lots
   where hub_id = _hub_id and commodity_id = _commodity_id
     and lot_code !~ '-OPENING$'
     and (received_at at time zone 'Africa/Kampala')::date = (now() at time zone 'Africa/Kampala')::date;

  insert into public.stock_lots (
    lot_code, hub_id, commodity_id, arrangement, farmer_id, quality_grade,
    delivered_grams, accepted_grams, quarantined_grams, rejected_grams, rejection_reason,
    farmer_price_per_kg_ugx, reference, received_by, client_request_id,
    agreement_reference, payment_terms, quality_terms, delivery_terms, agreement_notes,
    payment_term_id, payment_settlement)
  values (
    _hub || '-' || _com || '-' || to_char(now() at time zone 'Africa/Kampala', 'YYMMDD') || '-' || lpad(_seq::text, 2, '0'),
    _hub_id, _commodity_id, _arrangement, _farmer_id, nullif(trim(_quality_grade), ''),
    _accepted + _quarantined + _rejected, _accepted, _quarantined, _rejected, nullif(trim(_rejection_reason), ''),
    _farmer_price_per_kg, nullif(trim(_reference), ''), auth.uid(), _client_request_id,
    nullif(trim(coalesce(_agreement_reference,'')), ''),
    _pay_label,
    nullif(trim(coalesce(_quality_terms,'')), ''),
    nullif(trim(coalesce(_delivery_terms,'')), ''),
    nullif(trim(coalesce(_agreement_notes,'')), ''),
    _payment_term_id, _settlement)
  returning * into _lot;

  _owner := case when _arrangement = 'consignment' then 'farmer' else 'luba' end;

  if _accepted > 0 then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, created_by)
    values (_lot.id, _group, _owner, case when _owner = 'farmer' then _farmer_id end, 'available', _accepted, 'intake', auth.uid());
  end if;
  if _quarantined > 0 then
    insert into public.lot_movements (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, created_by)
    values (_lot.id, _group, _owner, case when _owner = 'farmer' then _farmer_id end, 'quarantined', _quarantined, 'intake', auth.uid());
  end if;

  -- Credit terms raise the credit request here, in the same transaction as the lot:
  -- a different admin still has to approve it before the obligation is posted.
  if _settlement = 'credit' then
    perform public.request_outright_credit(
      _lot.id, _credit_due, 'Requested at delivery intake: ' || _pay_label, nullif(trim(coalesce(_reference, '')), ''));
  end if;

  return _lot;
end;
$$;

revoke all on function public.receive_delivery(
  uuid, uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text,
  text, text, text, text, text, uuid, text, text, date
) from public, anon, authenticated;
grant execute on function public.receive_delivery(
  uuid, uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text,
  text, text, text, text, text, uuid, text, text, date
) to authenticated;
