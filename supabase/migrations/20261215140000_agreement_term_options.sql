-- Agreement term options: dropdowns for payment, delivery and quality terms
-- --------------------------------------------------------------------------
-- The delivery form used to take payment, quality and delivery terms as free text,
-- and "payment terms" was only a label: a hub manager could type "credit 30 days"
-- and no credit obligation was created. Now:
--   * the options are rows an admin manages (no developer, no release needed);
--   * every payment option carries a settlement kind, and receive_delivery acts on it:
--     a credit option creates the credit request in the same transaction as the lot,
--     so the label and the money cannot disagree;
--   * every field keeps an "Other (specify)" option so nobody is blocked mid-delivery.
-- The lot keeps a text snapshot of what was chosen, so renaming or retiring an option
-- later never rewrites an old agreement.

create table if not exists public.agreement_term_options (
  id            uuid primary key default gen_random_uuid(),
  field         text not null check (field in ('payment', 'delivery', 'quality')),
  -- null = offered for both arrangements
  arrangement   public.supply_arrangement,
  -- quality options only: null = every commodity
  commodity_id  uuid references public.commodities(id) on delete restrict,
  label         text not null check (length(trim(label)) > 0),
  -- payment options only: what choosing it does
  --   immediate         paid at delivery, nothing owed afterwards
  --   credit            Luba owes the farmer; a credit request is raised for admin approval
  --   after_sale        consignment: the farmer is paid from the sale
  --   advance_then_sale consignment: label only for now (advances are recorded separately)
  settlement    text check (settlement in ('immediate', 'credit', 'after_sale', 'advance_then_sale')),
  credit_days   int check (credit_days between 1 and 365),
  is_other      boolean not null default false,
  sort_order    int not null default 100,
  is_active     boolean not null default true,
  created_by    uuid references auth.users(id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint term_option_payment_needs_settlement
    check ((field = 'payment' and (settlement is not null) <> is_other) or (field <> 'payment' and settlement is null)),
  constraint term_option_credit_days
    check ((settlement = 'credit') = (credit_days is not null)),
  constraint term_option_commodity_only_quality
    check (commodity_id is null or field = 'quality')
);

create unique index if not exists agreement_term_options_label_uidx
  on public.agreement_term_options (field, arrangement, commodity_id, (lower(trim(label)))) nulls not distinct;

alter table public.agreement_term_options enable row level security;
-- Read and written through the functions below only.
revoke all on public.agreement_term_options from public, anon, authenticated;

drop trigger if exists trg_audit_agreement_term_options on public.agreement_term_options;
create trigger trg_audit_agreement_term_options after insert or update or delete on public.agreement_term_options
  for each row execute function public.audit_row_change();
drop trigger if exists trg_no_delete_agreement_term_options on public.agreement_term_options;
create trigger trg_no_delete_agreement_term_options before delete on public.agreement_term_options
  for each row execute function public.forbid_mutation();

-- Starting list. Hub managers pick from these; an admin can change them on the
-- "Agreement terms" screen. Quality options are generic: the moisture limits and
-- grade names per commodity are Luba's to enter (see BUSINESS_DECISIONS.md section 2.2).
insert into public.agreement_term_options (field, arrangement, label, settlement, credit_days, is_other, sort_order) values
  ('payment', 'outright',    'Cash on delivery',                         'immediate', null, false, 10),
  ('payment', 'outright',    'Mobile Money on delivery',                 'immediate', null, false, 20),
  ('payment', 'outright',    'Credit 7 days',                            'credit',    7,    false, 30),
  ('payment', 'outright',    'Credit 14 days',                           'credit',    14,   false, 40),
  ('payment', 'outright',    'Credit 30 days',                           'credit',    30,   false, 50),
  ('payment', 'outright',    'Other (specify)',                          null,        null, true,  900),
  ('payment', 'consignment', 'Settlement after sale',                    'after_sale',        null, false, 10),
  ('payment', 'consignment', 'Advance, then settlement after sale',      'advance_then_sale', null, false, 20),
  ('payment', 'consignment', 'Other (specify)',                          null,                null, true,  900),
  ('delivery', null,         'Delivered to hub by farmer',               null, null, false, 10),
  ('delivery', null,         'Collected from farm by Luba',              null, null, false, 20),
  ('delivery', null,         'Farmer arranges transport, Luba reimburses', null, null, false, 30),
  ('delivery', null,         'Other (specify)',                          null, null, true,  900),
  ('quality',  null,         'Standard grade',                           null, null, false, 10),
  ('quality',  null,         'Hub inspection decides',                   null, null, false, 20),
  ('quality',  null,         'Other (specify)',                          null, null, true,  900)
on conflict do nothing;

-- What the lot recorded, beyond the text label it already had.
alter table public.stock_lots
  add column if not exists payment_term_id uuid references public.agreement_term_options(id),
  add column if not exists payment_settlement text
    check (payment_settlement in ('immediate', 'credit', 'after_sale', 'advance_then_sale'));

-- ---------------------------------------------------------------------------
-- Reading the options (hub managers, and anyone who may read everything)
-- ---------------------------------------------------------------------------
create or replace function public.list_agreement_term_options(_include_inactive boolean default false)
returns table (
  id uuid, field text, arrangement public.supply_arrangement, commodity_id uuid, commodity_name text,
  label text, settlement text, credit_days int, is_other boolean, sort_order int, is_active boolean
)
language sql stable security definer set search_path = ''
as $$
  select o.id, o.field, o.arrangement, o.commodity_id, c.name, o.label, o.settlement, o.credit_days,
         o.is_other, o.sort_order, o.is_active
  from public.agreement_term_options o
  left join public.commodities c on c.id = o.commodity_id
  where (public.is_admin() or public.can_read_all()
         or exists (select 1 from public.hub_managers m where m.user_id = auth.uid()))
    and (o.is_active or (coalesce(_include_inactive, false) and public.is_admin()))
  order by o.field, o.arrangement nulls first, o.commodity_id nulls first, o.sort_order, o.label;
$$;
revoke all on function public.list_agreement_term_options(boolean) from public, anon, authenticated;
grant execute on function public.list_agreement_term_options(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Changing the options (platform admins). Options are retired, never deleted.
-- Field, arrangement and commodity are fixed once an option exists, so a label
-- cannot be made to mean something else after lots have used it.
-- ---------------------------------------------------------------------------
create or replace function public.save_agreement_term_option(
  _id           uuid,
  _field        text,
  _arrangement  public.supply_arrangement,
  _commodity_id uuid,
  _label        text,
  _settlement   text default null,
  _credit_days  int default null,
  _sort_order   int default 100
) returns public.agreement_term_options
language plpgsql security definer set search_path = ''
as $$
declare
  _row   public.agreement_term_options;
  _lbl   text := trim(coalesce(_label, ''));
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can change agreement terms' using errcode = 'insufficient_privilege';
  end if;
  if _lbl = '' then raise exception 'Give the option a name'; end if;

  if _id is null then
    if _field not in ('payment', 'delivery', 'quality') then
      raise exception 'Choose payment, delivery or quality';
    end if;
    if _field = 'payment' then
      if _settlement is null then raise exception 'Say what choosing this payment term does'; end if;
      if _arrangement is null then raise exception 'Payment terms belong to one arrangement: outright or consignment'; end if;
      if _settlement = 'credit' and _arrangement <> 'outright' then
        raise exception 'Only outright purchases can be on credit';
      end if;
      if _settlement in ('after_sale', 'advance_then_sale') and _arrangement <> 'consignment' then
        raise exception 'Settlement after sale applies to consignment only';
      end if;
      if _settlement = 'immediate' and _arrangement <> 'outright' then
        raise exception 'Paid on delivery applies to outright purchases only';
      end if;
      if _settlement = 'credit' and coalesce(_credit_days, 0) < 1 then
        raise exception 'Enter the number of credit days';
      end if;
    elsif _settlement is not null then
      raise exception 'Only payment terms have a settlement';
    end if;
    if _commodity_id is not null and _field <> 'quality' then
      raise exception 'Only quality terms can be set per commodity';
    end if;

    insert into public.agreement_term_options
      (field, arrangement, commodity_id, label, settlement, credit_days, sort_order, created_by)
    values
      (_field, _arrangement, _commodity_id, _lbl, _settlement,
       case when _settlement = 'credit' then _credit_days end,
       coalesce(_sort_order, 100), auth.uid())
    returning * into _row;
    return _row;
  end if;

  select * into _row from public.agreement_term_options where id = _id for update;
  if not found then raise exception 'Option not found'; end if;

  if _row.is_other then
    -- the "Other (specify)" safety valve keeps its name and meaning; only its place in the list moves
    update public.agreement_term_options
       set sort_order = coalesce(_sort_order, sort_order), updated_at = now()
     where id = _id returning * into _row;
    return _row;
  end if;

  if _row.field = 'payment' and _row.settlement is distinct from _settlement then
    raise exception 'What a payment term does cannot be changed. Retire it and add a new one.';
  end if;
  if _row.settlement = 'credit' and coalesce(_credit_days, 0) < 1 then
    raise exception 'Enter the number of credit days';
  end if;

  update public.agreement_term_options
     set label = _lbl,
         credit_days = case when _row.settlement = 'credit' then _credit_days end,
         sort_order = coalesce(_sort_order, sort_order),
         updated_at = now()
   where id = _id returning * into _row;
  return _row;
end;
$$;
revoke all on function public.save_agreement_term_option(uuid, text, public.supply_arrangement, uuid, text, text, int, int) from public, anon, authenticated;
grant execute on function public.save_agreement_term_option(uuid, text, public.supply_arrangement, uuid, text, text, int, int) to authenticated;

create or replace function public.set_agreement_term_option_active(_id uuid, _active boolean)
returns public.agreement_term_options
language plpgsql security definer set search_path = ''
as $$
declare _row public.agreement_term_options;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can change agreement terms' using errcode = 'insufficient_privilege';
  end if;
  select * into _row from public.agreement_term_options where id = _id for update;
  if not found then raise exception 'Option not found'; end if;
  if _row.is_other and not coalesce(_active, false) then
    raise exception 'The "Other (specify)" option stays on so a delivery is never blocked';
  end if;
  update public.agreement_term_options set is_active = coalesce(_active, false), updated_at = now()
   where id = _id returning * into _row;
  return _row;
end;
$$;
revoke all on function public.set_agreement_term_option_active(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_agreement_term_option_active(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- receive_delivery: payment terms now drive the settlement
-- ---------------------------------------------------------------------------
-- A different parameter list is a different function, so the previous one must go
-- or every call that omits the new arguments becomes ambiguous (see 20261213290000).
drop function if exists public.receive_delivery(
  uuid, uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text,
  text, text, text, text, text
);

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
    if nullif(trim(coalesce(_payment_terms, '')), '') is not null then
      raise exception 'Choose the payment terms from the list';
    end if;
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