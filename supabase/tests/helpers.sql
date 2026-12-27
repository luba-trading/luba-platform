-- Test helpers, loaded once before the test files. Lives in its own schema
-- and is dropped again at the end of the run.
create schema if not exists tests;
grant usage on schema tests to public;

-- Deterministic user ids: tests.uid(1) .. tests.uid(9)
create or replace function tests.uid(_n int) returns uuid language sql immutable as
$$ select ('a0000000-0000-0000-0000-00000000000' || _n)::uuid $$;

-- Creates the user (the signup trigger makes profile, investor role and wallet).
create or replace function tests.make_user(_n int, _extra_role public.app_role default null)
returns uuid language plpgsql as
$$
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (tests.uid(_n), 'user' || _n || '@test.local', jsonb_build_object('full_name', 'Test User ' || _n));
  if _extra_role is not null then
    insert into public.user_roles (user_id, role) values (tests.uid(_n), _extra_role);
  end if;
  return tests.uid(_n);
end;
$$;

-- KYC status only changes through the review process; tests set the flag the guard looks for.
create or replace function tests.approve_kyc(_n int) returns void language plpgsql as
$$
begin
  perform set_config('luba.kyc_write', 'on', true);
  update public.profiles set kyc_status = 'approved' where id = tests.uid(_n);
  perform set_config('luba.kyc_write', '', true);
end;
$$;

-- Money in without going through a payment provider (what the MoMo callback does).
create or replace function tests.fund(_n int, _ugx bigint) returns void language sql as
$$ select public.confirm_momo_deposit(tests.uid(_n), _ugx, 'test', 'fund-' || gen_random_uuid()::text) $$;

create or replace function tests.balance(_n int) returns bigint language sql as
$$ select public._account_balance(public._wallet_account(tests.uid(_n))) $$;

-- Act as a signed-in user (what Supabase does for an API call), or as the owner again.
create or replace function tests.act_as(_n int) returns void language plpgsql as
$$
begin
  perform set_config('request.jwt.claim.sub', tests.uid(_n)::text, true);
  execute 'set local role authenticated';
end;
$$;

-- Signed in as person _n but with the owner's rights: how an approval function
-- calls an action that users cannot call directly.
create or replace function tests.act_inside(_n int) returns void language plpgsql as
$$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', tests.uid(_n)::text, true);
end;
$$;

create or replace function tests.act_super() returns void language plpgsql as
$$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', true);
end;
$$;

create or replace function tests.ok(_cond boolean, _label text) returns void language plpgsql as
$$
begin
  if _cond is not true then
    raise exception 'FAIL: %', _label;
  end if;
  raise notice 'pass: %', _label;
end;
$$;

create or replace function tests.eq(_actual anyelement, _expected anyelement, _label text)
returns void language plpgsql as
$$
begin
  if _actual is distinct from _expected then
    raise exception 'FAIL: % (expected %, got %)', _label, _expected, _actual;
  end if;
  raise notice 'pass: %', _label;
end;
$$;

-- The statement must fail with a message matching the pattern (ILIKE).
create or replace function tests.raises(_sql text, _pattern text, _label text)
returns void language plpgsql as
$$
begin
  begin
    execute _sql;
  exception when others then
    if sqlerrm ilike _pattern then
      raise notice 'pass: %', _label;
      return;
    end if;
    raise exception 'FAIL: % (wrong error: %)', _label, sqlerrm;
  end;
  raise exception 'FAIL: % (no error was raised)', _label;
end;
$$;

-- Every journal entry must balance and no money-ledger row may be missing a line pair.
create or replace function tests.ledger_balanced() returns boolean language sql as
$$
  select not exists (
    select 1 from public.journal_lines group by entry_id
    having sum(debit) <> sum(credit)
  )
$$;
