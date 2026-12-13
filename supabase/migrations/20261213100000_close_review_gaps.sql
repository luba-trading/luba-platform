-- Closing three review gaps
-- =========================
-- 1. Referral codes could be claimed by any investor at any time, including one who had
--    been trading for months, which would let an agent collect a bonus on a customer they
--    did not bring. A code can now be claimed only while the account is new.
-- 2. An admin who also held the bulk_buyer role could decide their own offer.
-- 3. One admin could write off in-transit stock alone. It now takes a proposal by one
--    admin and a confirmation by a different one, and neither may be the person who
--    dispatched or received the transfer.

-- ---------------------------------------------------------------------
-- 1. Referral codes are for sign-up
-- ---------------------------------------------------------------------
create or replace function public.claim_referral_code(_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _me    uuid := auth.uid();
  _code  text := upper(trim(coalesce(_code, '')));
  _rc    public.agent_referral_codes;
  _p     public.profiles;
  _id    uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _code = '' then
    raise exception 'Enter a referral code';
  end if;

  if not public.has_role('investor') then
    raise exception 'Referral codes can only be used by investor accounts';
  end if;

  -- Already attributed: return the existing attribution (idempotent), whatever the age.
  select id into _id from public.investor_referrals where referred_investor_id = _me;
  if found then
    return _id;
  end if;

  -- A referral is for someone the agent brought in: a new account that has not yet been
  -- through KYC. The message keeps the words "only be used" so the app drops the stored code.
  select * into _p from public.profiles where id = _me;
  if not found or _p.kyc_status = 'approved' or _p.created_at < now() - interval '48 hours' then
    raise exception 'Referral codes can only be used when you sign up';
  end if;

  select * into _rc from public.agent_referral_codes
   where code = _code and is_active
   limit 1;
  if not found then
    raise exception 'This referral code is not valid';
  end if;

  if _rc.agent_id = _me then
    raise exception 'You cannot use your own referral code';
  end if;

  insert into public.investor_referrals (referred_investor_id, agent_id, referral_code_id, code)
  values (_me, _rc.agent_id, _rc.id, _rc.code)
  on conflict (referred_investor_id) do nothing
  returning id into _id;

  if _id is null then
    select id into _id from public.investor_referrals where referred_investor_id = _me;
  end if;
  return _id;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Nobody decides their own bulk offer
-- ---------------------------------------------------------------------
create or replace function public.review_bulk_offer(
  _offer_id uuid,
  _status   public.bulk_offer_status,
  _note     text default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _o  public.bulk_purchase_offers;
  _note text := nullif(trim(coalesce(_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can review bulk offers' using errcode = 'insufficient_privilege';
  end if;
  if _status not in ('under_review', 'accepted', 'rejected') then
    raise exception 'Invalid review status';
  end if;
  select * into _o from public.bulk_purchase_offers where id = _offer_id for update;
  if not found then raise exception 'Offer not found'; end if;
  if _o.buyer_id = _me then
    raise exception 'You cannot review your own offer';
  end if;
  if _o.status in ('accepted', 'rejected', 'cancelled') then
    raise exception 'This offer has already been decided';
  end if;
  if _status in ('accepted', 'rejected') and _note is null then
    raise exception 'Add a note explaining the decision';
  end if;

  update public.bulk_purchase_offers
     set status = _status,
         admin_note = coalesce(_note, admin_note),
         decided_by = case when _status in ('accepted','rejected') then _me else decided_by end,
         decided_at = case when _status in ('accepted','rejected') then now() else decided_at end,
         updated_at = now()
   where id = _o.id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Transfer write-offs need two admins
-- ---------------------------------------------------------------------
alter table public.hub_transfers
  add column discrepancy_proposed_by    uuid references public.profiles (id) on delete restrict,
  add column discrepancy_proposed_at    timestamptz,
  add column discrepancy_proposal_note  text,
  add column discrepancy_proposed_grams bigint check (discrepancy_proposed_grams > 0),
  add constraint hub_transfers_proposal_complete check (
    (discrepancy_proposed_by is null) = (discrepancy_proposed_at is null)
    and (discrepancy_proposed_by is null) = (discrepancy_proposed_grams is null)
  );

create or replace function public.propose_hub_transfer_discrepancy(
  _transfer_id uuid,
  _note text
) returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _row public.hub_transfers;
  _remaining bigint;
  _note_clean text := nullif(trim(coalesce(_note, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can propose a transfer write-off' using errcode = 'insufficient_privilege';
  end if;
  if _note_clean is null then
    raise exception 'A discrepancy note is required';
  end if;

  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if _t.status not in ('in_transit', 'partially_received') then
    raise exception 'Only in-transit transfers can have a write-off proposed';
  end if;
  _remaining := _t.dispatched_grams - _t.received_grams - _t.discrepancy_grams;
  if _remaining <= 0 then
    raise exception 'No remaining in-transit quantity to write off';
  end if;
  if _t.discrepancy_proposed_by is not null then
    raise exception 'A write-off is already proposed for this transfer';
  end if;
  if _me in (_t.dispatched_by, _t.received_by) then
    raise exception 'You dispatched or received this transfer, so you cannot propose its write-off';
  end if;

  update public.hub_transfers
     set discrepancy_proposed_by    = _me,
         discrepancy_proposed_at    = now(),
         discrepancy_proposal_note  = _note_clean,
         discrepancy_proposed_grams = _remaining,
         updated_at = now()
   where id = _t.id
  returning * into _row;
  return _row;
end;
$$;

create or replace function public.withdraw_hub_transfer_discrepancy(_transfer_id uuid)
returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _t public.hub_transfers;
  _row public.hub_transfers;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can withdraw a transfer write-off' using errcode = 'insufficient_privilege';
  end if;
  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if _t.discrepancy_proposed_by is null then
    raise exception 'No write-off is proposed for this transfer';
  end if;
  -- Any admin may decline a proposal; the audit log keeps who proposed and who withdrew.
  update public.hub_transfers
     set discrepancy_proposed_by    = null,
         discrepancy_proposed_at    = null,
         discrepancy_proposal_note  = null,
         discrepancy_proposed_grams = null,
         updated_at = now()
   where id = _t.id
  returning * into _row;
  return _row;
end;
$$;

create or replace function public.close_hub_transfer_discrepancy(
  _transfer_id uuid,
  _note text
) returns public.hub_transfers
language plpgsql security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
  _t public.hub_transfers;
  _row public.hub_transfers;
  _remaining bigint;
  _left bigint;
  _take bigint;
  _group uuid := gen_random_uuid();
  _note_clean text := nullif(trim(coalesce(_note, '')), '');
  a record;
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can close transfer discrepancies' using errcode = 'insufficient_privilege';
  end if;
  if _note_clean is null then
    raise exception 'A discrepancy note is required';
  end if;

  select * into _t from public.hub_transfers where id = _transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if _t.status not in ('in_transit', 'partially_received') then
    raise exception 'Only in-transit transfers can be closed with a discrepancy';
  end if;

  _remaining := _t.dispatched_grams - _t.received_grams - _t.discrepancy_grams;
  if _remaining <= 0 then
    raise exception 'No remaining in-transit quantity to close';
  end if;

  -- Two people: one proposes the write-off, a different admin confirms it, and neither
  -- may be the person who dispatched or received the stock.
  if _t.discrepancy_proposed_by is null then
    raise exception 'A write-off must be proposed by one admin and confirmed by another';
  end if;
  if _t.discrepancy_proposed_by = _me then
    raise exception 'A different admin must confirm this write-off';
  end if;
  if _me in (_t.dispatched_by, _t.received_by) then
    raise exception 'You dispatched or received this transfer, so you cannot confirm its write-off';
  end if;
  if _t.discrepancy_proposed_grams is distinct from _remaining then
    raise exception 'The quantity in transit has changed since this write-off was proposed. Withdraw it and propose again';
  end if;

  _left := _remaining;

  for a in
    select ta.*, (ta.dispatched_grams - ta.received_grams - ta.discrepancy_grams) as pending_grams
    from public.hub_transfer_lot_allocations ta
    join public.stock_lots l on l.id = ta.source_lot_id
    where ta.transfer_id = _t.id
      and (ta.dispatched_grams - ta.received_grams - ta.discrepancy_grams) > 0
    order by l.received_at asc, l.id asc
    for update of ta
  loop
    exit when _left <= 0;
    _take := least(_left, a.pending_grams);

    -- Remove missing grams from in_transit on the source lot (count adjustment / loss).
    insert into public.lot_movements
      (lot_id, movement_group, owner_kind, owner_id, state, grams, movement_type, reference, note, created_by)
    values
      (a.source_lot_id, _group, _t.owner_kind, _t.owner_id, 'in_transit', -_take, 'count_adjustment',
       _t.id::text, _note_clean, _me);

    update public.hub_transfer_lot_allocations
       set discrepancy_grams = discrepancy_grams + _take
     where id = a.id;

    _left := _left - _take;
  end loop;

  if _left > 0 then
    raise exception 'Could not allocate discrepancy across transfer lots (% g remaining)', _left;
  end if;

  update public.hub_transfers
     set discrepancy_grams = discrepancy_grams + _remaining,
         receipt_note = coalesce(receipt_note, _note_clean),
         status = 'received',
         updated_at = now()
   where id = _t.id
  returning * into _row;

  return _row;
end;
$$;

-- list_hub_transfers gains the proposal columns, which changes its return type.
drop function public.list_hub_transfers(uuid, public.hub_transfer_status, integer);

create or replace function public.list_hub_transfers(
  _hub_id uuid default null,
  _status public.hub_transfer_status default null,
  _limit integer default 100
) returns table (
  id uuid,
  client_request_id uuid,
  source_hub_id uuid,
  source_hub_code text,
  source_hub_name text,
  destination_hub_id uuid,
  destination_hub_code text,
  destination_hub_name text,
  commodity_id uuid,
  commodity_code text,
  commodity_name text,
  owner_kind public.stock_owner_kind,
  owner_id uuid,
  requested_grams bigint,
  dispatched_grams bigint,
  received_grams bigint,
  discrepancy_grams bigint,
  status public.hub_transfer_status,
  reference text,
  note text,
  receipt_note text,
  receipt_condition text,
  requested_by uuid,
  requested_at timestamptz,
  approved_by uuid,
  approved_at timestamptz,
  dispatched_by uuid,
  dispatched_at timestamptz,
  received_by uuid,
  received_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  discrepancy_proposed_by uuid,
  discrepancy_proposed_at timestamptz,
  discrepancy_proposal_note text,
  discrepancy_proposed_grams bigint
)
language sql stable security definer set search_path = ''
as $$
  select
    t.id,
    t.client_request_id,
    t.source_hub_id,
    sh.code as source_hub_code,
    sh.name as source_hub_name,
    t.destination_hub_id,
    dh.code as destination_hub_code,
    dh.name as destination_hub_name,
    t.commodity_id,
    c.code as commodity_code,
    c.name as commodity_name,
    t.owner_kind,
    t.owner_id,
    t.requested_grams,
    t.dispatched_grams,
    t.received_grams,
    t.discrepancy_grams,
    t.status,
    t.reference,
    t.note,
    t.receipt_note,
    t.receipt_condition,
    t.requested_by,
    t.requested_at,
    t.approved_by,
    t.approved_at,
    t.dispatched_by,
    t.dispatched_at,
    t.received_by,
    t.received_at,
    t.cancelled_by,
    t.cancelled_at,
    t.cancel_reason,
    t.discrepancy_proposed_by,
    t.discrepancy_proposed_at,
    t.discrepancy_proposal_note,
    t.discrepancy_proposed_grams
  from public.hub_transfers t
  join public.hubs sh on sh.id = t.source_hub_id
  join public.hubs dh on dh.id = t.destination_hub_id
  join public.commodities c on c.id = t.commodity_id
  where (_status is null or t.status = _status)
    and (
      public.can_read_all()
      or public.is_hub_manager_of(t.source_hub_id)
      or public.is_hub_manager_of(t.destination_hub_id)
    )
    and (
      _hub_id is null
      or t.source_hub_id = _hub_id
      or t.destination_hub_id = _hub_id
    )
  order by t.requested_at desc
  limit least(greatest(coalesce(_limit, 100), 1), 500);
$$;

revoke all on function
  public.propose_hub_transfer_discrepancy(uuid, text),
  public.withdraw_hub_transfer_discrepancy(uuid),
  public.list_hub_transfers(uuid, public.hub_transfer_status, integer)
from public, anon, authenticated;
grant execute on function
  public.propose_hub_transfer_discrepancy(uuid, text),
  public.withdraw_hub_transfer_discrepancy(uuid),
  public.list_hub_transfers(uuid, public.hub_transfer_status, integer)
to authenticated;
