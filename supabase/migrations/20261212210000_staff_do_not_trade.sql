-- Staff do not trade
-- =====================================================================
-- Platform admins, hub managers and auditors run, watch or hold the platform's
-- stock and money. They set prices, approve deposits and withdrawals, quote
-- buy-backs, release produce and see every investor's holdings. None of them
-- may also be a customer of the platform. (Marketing agents are not staff for
-- this purpose: the existing self-referral check covers their conflict.)
--
-- Until now nothing enforced it. Every sign-up is given the investor role, so an
-- admin who had finished KYC could trade, deposit and list produce like anyone.
--
-- The rule, in four parts:
--
-- 1. A staff member cannot trade or fund a wallet. `_assert_can_trade` already
--    guards trade quotes, trade execution, buy-backs, marketplace listings and
--    offers and Mobile Money deposits, so it now refuses staff first. Bank
--    deposits did not go through it, so submit_bank_deposit refuses staff too.
--
-- 2. Staff cannot hold the investor, corporate investor or bulk buyer roles.
--    Granting one to staff is refused, and granting a staff role removes them.
--    A person who later leaves staff is not an investor again until someone
--    grants it, as a decision.
--
-- 3. Nobody becomes staff while they still have something on the platform: money
--    in a wallet, produce, a withdrawal or deposit in flight. Otherwise a person
--    could be stranded holding money they are no longer allowed to move. The
--    approving admin is told exactly what is left. This is a trigger on
--    user_roles, so it holds for every way a role can be granted.
--
-- 4. Withdrawals and collections stay open to staff. Those only take things off
--    the platform, so anyone already holding money or produce can still get out.
--
-- Existing staff: the block below strips the trading roles from every staff
-- member who has nothing on the platform. Anyone who still has money or produce
-- keeps the role until they have cashed out, cannot trade in the meantime, and is
-- named in a NOTICE so it can be dealt with. To see who that is before you push:
--
--   select p.email, public._still_on_platform(ur.user_id)
--     from public.user_roles ur join public.profiles p on p.id = ur.user_id
--    where ur.role in ('platform_admin','hub_manager','auditor')
--      and cardinality(public._still_on_platform(ur.user_id)) > 0;
--
-- (_still_on_platform is created below, so run that after the migration, or read
-- the NOTICEs it prints.)
--
-- Not decided here: whether staff may also be farmers. A hub manager who delivers
-- produce to the hub they run is a conflict of the same kind, but it needs a
-- decision about real people, so it is left as it is.

-- ---------------------------------------------------------------------
-- 1. Helpers
-- ---------------------------------------------------------------------
create or replace function public._is_staff_member(_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles
     where user_id = _user and role in ('platform_admin', 'hub_manager', 'auditor')
  );
$$;

create or replace function public._assert_not_staff(_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if public._is_staff_member(_user) then
    raise exception 'Staff accounts cannot trade or fund a wallet'
      using errcode = 'insufficient_privilege';
  end if;
end;
$$;

-- What a person still has on the platform, in words, empty when nothing. Used to
-- refuse making them staff, and to explain why.
create or replace function public._still_on_platform(_user uuid)
returns text[] language plpgsql stable security definer set search_path = '' as $$
declare
  _out    text[] := '{}';
  _wallet uuid   := public._wallet_account(_user);
  _bal    bigint;
  _grams  bigint;
begin
  if _wallet is not null then
    _bal := public._account_balance(_wallet);
    if _bal <> 0 then
      _out := _out || format('UGX %s in their wallet', to_char(_bal, 'FM999,999,999,999,999'));
    end if;
  end if;

  -- Total held, including produce reserved for a collection, a buy-back or a
  -- listing: that is still theirs until it settles.
  select coalesce(sum(grams), 0) into _grams from public.holding_balances where investor_id = _user;
  if _grams <> 0 then
    _out := _out || format('%s kg of produce', round(_grams / 1000.0, 1));
  end if;

  if exists (select 1 from public.withdrawal_requests
              where investor_id = _user and status in ('pending', 'approved')) then
    _out := _out || 'a withdrawal that has not been paid out';
  end if;
  if exists (select 1 from public.bank_deposit_requests
              where investor_id = _user and status = 'pending') then
    _out := _out || 'a bank deposit waiting for review';
  end if;
  if exists (select 1 from public.momo_deposit_intents
              where investor_id = _user and status = 'awaiting_payment' and expires_at > now()) then
    _out := _out || 'a Mobile Money deposit waiting for payment';
  end if;

  return _out;
end;
$$;

revoke execute on function public._is_staff_member(uuid)   from public, anon, authenticated;
revoke execute on function public._assert_not_staff(uuid)  from public, anon, authenticated;
revoke execute on function public._still_on_platform(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Trading and funding refuse staff
-- ---------------------------------------------------------------------
create or replace function public._assert_can_trade(_investor uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare
  _p public.profiles;
begin
  if _investor is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  -- First, and with its own message: a staff member who also has an old investor
  -- role must be told why, not that they need KYC.
  perform public._assert_not_staff(_investor);
  select * into _p from public.profiles where id = _investor;
  if not found then
    raise exception 'Your account must be KYC-approved before trading';
  end if;
  if _p.account_status in ('suspended', 'closed') then
    perform public._assert_not_restricted(_investor, 'buying');
  end if;
  if not (_p.is_active and _p.kyc_status = 'approved') then
    raise exception 'Your account must be KYC-approved before trading';
  end if;
  if not exists (select 1 from public.user_roles where user_id = _investor
                 and role in ('investor', 'corporate_investor')) then
    raise exception 'Only investors can trade' using errcode = 'insufficient_privilege';
  end if;
end;
$$;

create or replace function public.submit_bank_deposit(
  _amount_ugx bigint, _bank_reference text, _proof_path text
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare _id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  perform public._assert_not_staff(auth.uid());
  if public._wallet_account(auth.uid()) is null then
    raise exception 'No wallet on this account';
  end if;
  if coalesce(trim(_bank_reference), '') = '' or coalesce(trim(_proof_path), '') = '' then
    raise exception 'Bank reference and proof of payment are required';
  end if;
  -- proof must live in the investor's own folder and be uploaded
  if split_part(_proof_path, '/', 1) <> auth.uid()::text then
    raise exception 'Invalid proof file path';
  end if;
  if not exists (select 1 from storage.objects o
                 where o.bucket_id = 'deposit-proofs' and o.name = _proof_path) then
    raise exception 'Proof of payment file not found. Upload it again.';
  end if;

  insert into public.bank_deposit_requests (investor_id, amount_ugx, bank_reference, proof_path)
  values (auth.uid(), _amount_ugx, trim(_bank_reference), _proof_path)
  returning id into _id;
  return _id;
exception
  when unique_violation then
    raise exception 'This bank reference has already been submitted';
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Existing staff: strip the trading roles from anyone with nothing on the platform
-- ---------------------------------------------------------------------
do $$
declare
  r       record;
  _left   text[];
  _clean  int := 0;
  _kept   int := 0;
begin
  for r in
    select distinct ur.user_id
      from public.user_roles ur
     where ur.role in ('platform_admin', 'hub_manager', 'auditor')
       and exists (select 1 from public.user_roles t
                    where t.user_id = ur.user_id
                      and t.role in ('investor', 'corporate_investor', 'bulk_buyer'))
  loop
    _left := public._still_on_platform(r.user_id);
    if cardinality(_left) = 0 then
      delete from public.user_roles
       where user_id = r.user_id and role in ('investor', 'corporate_investor', 'bulk_buyer');
      _clean := _clean + 1;
    else
      _kept := _kept + 1;
      raise notice 'Staff member % still has % - they keep the investor role until they have cashed out, but cannot trade',
        (select email from public.profiles where id = r.user_id), array_to_string(_left, '; ');
    end if;
  end loop;
  raise notice 'Staff do not trade: % staff account(s) moved off the investor role, % still to cash out', _clean, _kept;
end $$;

-- ---------------------------------------------------------------------
-- 4. Roles: the rule holds however a role is granted
-- ---------------------------------------------------------------------
create or replace function public._guard_staff_roles()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  _left text[];
begin
  if new.role in ('platform_admin', 'hub_manager', 'auditor') then
    _left := public._still_on_platform(new.user_id);
    if cardinality(_left) > 0 then
      raise exception 'Cannot make this person % yet. Staff do not trade, and they still have: %. They must withdraw the money, collect or sell the produce, and let pending requests finish first.',
        replace(new.role::text, '_', ' '), array_to_string(_left, '; ');
    end if;
  elsif new.role in ('investor', 'corporate_investor', 'bulk_buyer') then
    if public._is_staff_member(new.user_id) then
      raise exception 'Staff cannot be investors or bulk buyers. Remove their staff role first.';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public._staff_leave_trading()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.role in ('platform_admin', 'hub_manager', 'auditor') then
    delete from public.user_roles
     where user_id = new.user_id and role in ('investor', 'corporate_investor', 'bulk_buyer');
  end if;
  return null;
end;
$$;

revoke execute on function public._guard_staff_roles()   from public, anon, authenticated;
revoke execute on function public._staff_leave_trading() from public, anon, authenticated;

create trigger guard_staff_roles
  before insert on public.user_roles
  for each row execute function public._guard_staff_roles();

create trigger staff_leave_trading
  after insert on public.user_roles
  for each row execute function public._staff_leave_trading();
