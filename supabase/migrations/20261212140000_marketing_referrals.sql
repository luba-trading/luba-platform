-- Marketing agent referrals (proposal §3: "Marketing Agent")
-- =========================================================
-- A marketing agent gets a shareable referral code. When a new investor signs up
-- through that code, the attribution is recorded once. The agent can see who
-- they referred and whether those investors became active (KYC approved) — but
-- never another investor's portfolio, wallet, holdings or personal documents.
--
-- "Earnings" are a calculated figure: activated referrals (KYC approved) times
-- the configurable referral_bonus_ugx setting. No money is moved automatically;
-- payout is an admin/business process. The bonus default is 0 until the business
-- sets a rate (see docs/BUSINESS_DECISIONS.md — referral commission is not yet
-- an agreed money rule beyond the proposal's "view referral earnings").
--
-- Capture flow: the web app stores ?ref=CODE at sign-up and calls
-- claim_referral_code() once a session exists. The claim is idempotent and only
-- records an attribution for an investor who has none yet.

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
alter table public.platform_settings
  add column if not exists referral_bonus_ugx bigint not null default 0
    check (referral_bonus_ugx >= 0);

comment on column public.platform_settings.referral_bonus_ugx is
  'UGX credited as a referral earning per activated (KYC-approved) referred investor. Calculated for display only; no automatic ledger entry. 0 until agreed.';

-- ---------------------------------------------------------------------
-- 2. Referral codes (one active code per agent)
-- ---------------------------------------------------------------------
create table public.agent_referral_codes (
  id          uuid primary key default gen_random_uuid(),
  agent_id    uuid not null references public.profiles (id) on delete restrict,
  code        text not null,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  constraint agent_referral_codes_code_format check (code ~ '^[A-Z0-9]{6,12}$')
);

-- One active code per agent; codes are globally unique (case/format constrained).
create unique index agent_referral_codes_code_uq on public.agent_referral_codes (code);
create unique index agent_referral_codes_one_active_per_agent
  on public.agent_referral_codes (agent_id) where is_active;

alter table public.agent_referral_codes enable row level security;

-- An agent sees only their own code; admins/auditors see all.
create policy agent_referral_codes_select on public.agent_referral_codes
  for select to authenticated
  using (agent_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.agent_referral_codes from anon, authenticated;
revoke all on public.agent_referral_codes from anon;
grant select on public.agent_referral_codes to authenticated;

create trigger agent_referral_codes_no_delete before delete on public.agent_referral_codes
  for each row execute function public.forbid_mutation();
create trigger agent_referral_codes_no_truncate before truncate on public.agent_referral_codes
  for each statement execute function public.forbid_mutation();
create trigger audit_agent_referral_codes after insert or update on public.agent_referral_codes
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 3. Attributions (one per referred investor)
-- ---------------------------------------------------------------------
create table public.investor_referrals (
  id                    uuid primary key default gen_random_uuid(),
  referred_investor_id  uuid not null references public.profiles (id) on delete restrict,
  agent_id              uuid not null references public.profiles (id) on delete restrict,
  referral_code_id      uuid not null references public.agent_referral_codes (id) on delete restrict,
  code                  text not null,
  attributed_at         timestamptz not null default now(),
  constraint investor_referrals_one_per_investor unique (referred_investor_id),
  constraint investor_referrals_no_self_referral check (referred_investor_id <> agent_id)
);

create index investor_referrals_agent_idx on public.investor_referrals (agent_id, attributed_at desc);

alter table public.investor_referrals enable row level security;

-- Agent sees their own attributions; admins/auditors see all. The referred
-- investor can see their own attribution row (harmless; no agent secrets).
create policy investor_referrals_select on public.investor_referrals
  for select to authenticated
  using (agent_id = auth.uid() or referred_investor_id = auth.uid() or public.can_read_all());

revoke insert, update, delete, truncate on public.investor_referrals from anon, authenticated;
revoke all on public.investor_referrals from anon;
grant select on public.investor_referrals to authenticated;

-- Append-only: an attribution is a historical fact.
create trigger investor_referrals_no_update before update on public.investor_referrals
  for each row execute function public.forbid_mutation();
create trigger investor_referrals_no_delete before delete on public.investor_referrals
  for each row execute function public.forbid_mutation();
create trigger investor_referrals_no_truncate before truncate on public.investor_referrals
  for each statement execute function public.forbid_mutation();
create trigger audit_investor_referrals after insert on public.investor_referrals
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 4. Functions
-- ---------------------------------------------------------------------

-- Generate/read the caller's referral code. Only marketing agents.
create or replace function public.ensure_my_referral_code()
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  _me   uuid := auth.uid();
  _code text;
  _try  text;
  _i    integer;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if not public.has_role('marketing_agent') then
    raise exception 'Only marketing agents have a referral code' using errcode = 'insufficient_privilege';
  end if;

  select code into _code from public.agent_referral_codes
   where agent_id = _me and is_active
   limit 1;
  if found then
    return _code;
  end if;

  -- Short, readable code derived from random bytes; retry on the unlikely collision.
  for _i in 1..10 loop
    _try := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    begin
      insert into public.agent_referral_codes (agent_id, code)
      values (_me, _try)
      returning code into _code;
      return _code;
    exception when unique_violation then
      -- could be an existing active code created concurrently, or a code collision
      select code into _code from public.agent_referral_codes
       where agent_id = _me and is_active limit 1;
      if found then return _code; end if;
    end;
  end loop;

  raise exception 'Could not generate a referral code, please try again';
end;
$$;

-- Claim a referral code for the signed-in investor. Idempotent: first attribution wins.
create or replace function public.claim_referral_code(_code text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  _me    uuid := auth.uid();
  _code  text := upper(trim(coalesce(_code, '')));
  _rc    public.agent_referral_codes;
  _id    uuid;
begin
  if _me is null then
    raise exception 'Not signed in' using errcode = 'insufficient_privilege';
  end if;
  if _code = '' then
    raise exception 'Enter a referral code';
  end if;

  -- Only an investor account can be attributed (prevents agents/admins self-attributing).
  if not public.has_role('investor') then
    raise exception 'Referral codes can only be used by investor accounts';
  end if;

  -- Already attributed: return existing attribution (idempotent).
  select id into _id from public.investor_referrals where referred_investor_id = _me;
  if found then
    return _id;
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

-- Agent view: referred investors + coarse activity. No portfolio/wallet amounts.
create or replace function public.get_my_referrals()
returns table (
  referral_id        uuid,
  referred_name      text,
  referred_contact   text,
  kyc_status         text,
  account_status     text,
  registered_at      timestamptz,
  activated          boolean,
  has_deposited      boolean,
  has_traded         boolean,
  trade_count        bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me uuid := auth.uid();
begin
  if _me is null or not public.has_role('marketing_agent') then
    raise exception 'Only marketing agents can view referrals' using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    r.id,
    coalesce(nullif(trim(p.full_name), ''), 'Investor') as referred_name,
    case
      when coalesce(trim(p.phone), '') <> '' then
        left(p.phone, 4) || '****' || right(p.phone, 2)
      when coalesce(trim(p.email), '') <> '' then
        left(split_part(p.email, '@', 1), 2) || '***@' || split_part(p.email, '@', 2)
      else null
    end as referred_contact,
    p.kyc_status::text,
    p.account_status::text,
    r.attributed_at,
    (p.kyc_status = 'approved') as activated,
    exists (
      select 1 from public.bank_deposit_requests b
      where b.investor_id = p.id and b.status = 'approved'
    ) or exists (
      select 1 from public.momo_deposit_intents m
      where m.investor_id = p.id and m.status = 'paid'
    ) as has_deposited,
    exists (
      select 1 from public.trade_quotes tq
      where tq.investor_id = p.id and tq.status = 'executed'
    ) as has_traded,
    (
      select count(*)::bigint from public.trade_quotes tq
      where tq.investor_id = p.id and tq.status = 'executed'
    ) as trade_count
  from public.investor_referrals r
  join public.profiles p on p.id = r.referred_investor_id
  where r.agent_id = _me
  order by r.attributed_at desc;
end;
$$;

-- Agent summary: counts + calculated earnings (no money movement).
create or replace function public.get_my_referral_summary()
returns table (
  referral_code      text,
  total_referrals    bigint,
  activated_referrals bigint,
  bonus_per_activation_ugx bigint,
  calculated_earnings_ugx  bigint
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  _me    uuid := auth.uid();
  _code  text;
  _bonus bigint;
  _total bigint;
  _act   bigint;
begin
  if _me is null or not public.has_role('marketing_agent') then
    raise exception 'Only marketing agents can view referral summary' using errcode = 'insufficient_privilege';
  end if;

  select c.code into _code from public.agent_referral_codes c
   where c.agent_id = _me and c.is_active limit 1;
  select s.referral_bonus_ugx into _bonus from public.platform_settings s limit 1;

  select count(*)::bigint,
         count(*) filter (where p.kyc_status = 'approved')::bigint
    into _total, _act
    from public.investor_referrals r
    join public.profiles p on p.id = r.referred_investor_id
   where r.agent_id = _me;

  return query select _code, coalesce(_total,0), coalesce(_act,0),
                      coalesce(_bonus,0),
                      coalesce(_act,0) * coalesce(_bonus,0);
end;
$$;

-- Admin view: all referrals with agent identity and referred investor identity.
create or replace function public.admin_list_referrals()
returns table (
  referral_id        uuid,
  attributed_at      timestamptz,
  code               text,
  agent_id           uuid,
  agent_name         text,
  agent_email        text,
  referred_investor_id uuid,
  referred_name      text,
  referred_email     text,
  referred_phone     text,
  kyc_status         text,
  account_status     text,
  activated          boolean,
  has_deposited      boolean,
  has_traded         boolean,
  trade_count        bigint
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can view referrals' using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    r.id,
    r.attributed_at,
    r.code,
    r.agent_id,
    coalesce(nullif(trim(a.full_name), ''), a.email, 'Agent') as agent_name,
    a.email as agent_email,
    r.referred_investor_id,
    coalesce(nullif(trim(p.full_name), ''), p.email, 'Investor') as referred_name,
    p.email as referred_email,
    p.phone as referred_phone,
    p.kyc_status::text,
    p.account_status::text,
    (p.kyc_status = 'approved') as activated,
    exists (select 1 from public.bank_deposit_requests b where b.investor_id = p.id and b.status = 'approved')
      or exists (select 1 from public.momo_deposit_intents m where m.investor_id = p.id and m.status = 'paid') as has_deposited,
    exists (select 1 from public.trade_quotes tq where tq.investor_id = p.id and tq.status = 'executed') as has_traded,
    (select count(*)::bigint from public.trade_quotes tq where tq.investor_id = p.id and tq.status = 'executed') as trade_count
  from public.investor_referrals r
  join public.profiles a on a.id = r.agent_id
  join public.profiles p on p.id = r.referred_investor_id
  order by r.attributed_at desc;
end;
$$;

-- Admin sets the referral bonus (display/calculation setting).
-- Extend the settings allowlist (function is the only write path; it rejects unknown keys).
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
    'marketplace_fee_bps', 'marketplace_listing_days', 'marketplace_enabled',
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

create or replace function public.admin_set_referral_bonus(_bonus_ugx bigint)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only platform admins can change referral settings' using errcode = 'insufficient_privilege';
  end if;
  if _bonus_ugx is null or _bonus_ugx < 0 then
    raise exception 'Bonus must be zero or a positive whole number';
  end if;
  perform public.update_platform_settings(jsonb_build_object('referral_bonus_ugx', _bonus_ugx),
    'Set referral bonus to UGX ' || _bonus_ugx::text || ' per activated referral');
end;
$$;

revoke execute on function
  public.ensure_my_referral_code(),
  public.claim_referral_code(text),
  public.get_my_referrals(),
  public.get_my_referral_summary(),
  public.admin_list_referrals(),
  public.admin_set_referral_bonus(bigint)
from public, anon;

grant execute on function
  public.ensure_my_referral_code(),
  public.claim_referral_code(text),
  public.get_my_referrals(),
  public.get_my_referral_summary()
to authenticated;

grant execute on function
  public.admin_list_referrals(),
  public.admin_set_referral_bonus(bigint)
to authenticated;
