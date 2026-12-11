-- Platform settings: nobody but a platform admin can change them, the change is
-- recorded, and there is no way round the guard with a raw UPDATE.
--
-- The last check is the one that matters: before migration ...240700 a single
-- `update platform_settings set trade_fee_ugx = 0` by an ordinary investor
-- succeeded, because RLS is evaluated per row and the column was simply
-- writable. The `authenticated` role now has no UPDATE privilege at all, so the
-- statement fails before any policy is consulted.
begin;

select tests.make_user(1);                                  -- investor
select tests.make_user(2);                                  -- investor, KYC approved
select tests.make_user(3, 'platform_admin');                -- admin
select tests.make_user(4, 'auditor');                       -- can read, cannot write
select tests.approve_kyc(2);

-- ---------------------------------------------------------------------
-- 1. A raw write is impossible, whatever the role
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.raises($$update public.platform_settings set trade_fee_ugx = 0$$,
  '%permission denied%', 'an investor cannot update platform settings directly');
select tests.act_as(2);
select tests.raises($$update public.platform_settings set withdrawal_max_ugx = 999999999999$$,
  '%permission denied%', 'a verified investor cannot raise their own withdrawal limit');
select tests.act_as(3);
select tests.raises($$update public.platform_settings set trade_fee_ugx = 0$$,
  '%permission denied%', 'not even an admin can write the table directly — the RPC is the only door');
select tests.act_super();

-- ---------------------------------------------------------------------
-- 2. The RPC refuses anyone without the admin role
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.raises($$select public.update_platform_settings('{"trade_fee_ugx": 0}'::jsonb)$$,
  '%Only a platform admin%', 'an investor cannot change settings through the function');
select tests.act_as(4);
select tests.raises($$select public.update_platform_settings('{"trade_fee_ugx": 0}'::jsonb)$$,
  '%Only a platform admin%', 'an auditor can read settings but not change them');
select tests.act_super();
select tests.eq((select trade_fee_ugx from public.platform_settings), 1000::bigint,
  'the fee is untouched by every refused attempt');

-- ---------------------------------------------------------------------
-- 3. An admin can change what is meant to be changeable
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.eq(
  (select trade_fee_ugx from public.update_platform_settings('{"trade_fee_ugx": 2000}'::jsonb)),
  2000::bigint, 'an admin changes the trade fee');
select tests.eq((select trade_fee_ugx from public.platform_settings), 2000::bigint,
  'and the new fee is what the platform now charges');
select public.update_platform_settings('{"withdrawal_max_ugx": 2500000, "storage_charges_enabled": true}'::jsonb);
select tests.act_super();
select tests.eq((select withdrawal_max_ugx from public.platform_settings), 2500000::bigint,
  'several settings can change in one call');
select tests.ok((select storage_charges_enabled from public.platform_settings),
  'a boolean setting is stored as a boolean, not a string');

-- ---------------------------------------------------------------------
-- 4. Who changed it is recorded, and a note can explain why
-- ---------------------------------------------------------------------
select tests.act_as(3);
select public.update_platform_settings('{"quote_ttl_seconds": 90}'::jsonb, 'price feed is slow today');
select tests.act_super();
select tests.eq((select quote_ttl_seconds from public.platform_settings), 90,
  'the new value is in force');
select tests.ok((select updated_by = tests.uid(3) from public.platform_settings),
  'the session identity is recorded as the person who changed it');
select tests.ok(
  (select new_data ->> 'note' = 'price feed is slow today'
   from public.audit_log
   where table_name = 'platform_settings' and action = 'UPDATE'
   order by id desc limit 1),
  'the reason given for the change is on the audit row');
select tests.ok(
  (select count(*) from public.audit_log where table_name = 'platform_settings' and action = 'UPDATE') >= 3,
  'every accepted change wrote an audit row');

-- ---------------------------------------------------------------------
-- 5. Mistakes are refused instead of half-applied
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises($$select public.update_platform_settings('{"trade_fee_ugx_typo": 1500}'::jsonb)$$,
  '%Unknown setting%', 'a misspelled setting is refused, not silently ignored');
select tests.raises($$select public.update_platform_settings('{"updated_by": null}'::jsonb)$$,
  '%Unknown setting%', 'the audit columns cannot be set by a caller');
select tests.raises($$select public.update_platform_settings('{}'::jsonb)$$,
  '%No settings%', 'an empty change is refused');
select tests.raises($$select public.update_platform_settings('{"trade_fee_ugx": 1500, "quote_ttl_seconds": 9999}'::jsonb)$$,
  '%quote_ttl_seconds%', 'one bad value refuses the whole change — nothing is applied part way');
select tests.act_super();
select tests.eq((select trade_fee_ugx from public.platform_settings), 2000::bigint,
  'the refused batch changed nothing');
select tests.eq((select quote_ttl_seconds from public.platform_settings), 90,
  'and the valid half of it did not leak through');

rollback;
