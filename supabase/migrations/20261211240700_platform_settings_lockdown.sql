-- =====================================================================
-- Platform settings: one guarded write path
-- =====================================================================
-- `platform_settings` sets the trade fee, the withdrawal limits, the quote TTL
-- and the storage rates. Two separate guards were meant to protect it, and
-- neither of them actually held:
--
--   * The RLS policy checks `is_admin()`, but Postgres row-level security is
--     row-level: when the row passes, it passes for every column. The trigger
--     that rewrites `updated_by`/`updated_at` is what made this look
--     column-guarded, and it only touches those two columns.
--
--   * Nothing limited the columns either. `authenticated` held a full UPDATE
--     grant, so any signed-in investor — KYC approved or not — could run
--
--         update platform_settings set trade_fee_ugx = 0;
--
--     and commit it. Demonstrated against the local database before this
--     migration: `is_admin()` returned false and the update still went through.
--
-- The fix is to remove the write from the client's reach entirely rather than
-- to try to express "only some columns" in a policy, which Postgres cannot do.
-- One SECURITY DEFINER function takes an explicit list of settings and refuses
-- edits to anything that is not a ticked setting. Anything a person could get
-- wrong by writing a raw UPDATE becomes impossible instead of merely unlikely.
--
-- Every write lands in audit_log with before/after rows, as it already did.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Close the direct write path
-- ---------------------------------------------------------------------
revoke update, references, trigger on public.platform_settings from authenticated;
drop policy if exists platform_settings_admin_update on public.platform_settings;

comment on table public.platform_settings is
  'Platform-wide settings. Readable by any signed-in user; writable only through '
  'public.update_platform_settings(), which records who changed what.';

-- The audit row for a settings change carries the reason, when one was given.
-- It is written by this wrapper rather than patched afterwards: audit_log is
-- append-only, and an UPDATE to add a note is (correctly) refused even for the
-- owner. The note arrives through a transaction-local setting, so a direct
-- UPDATE — should one ever be possible again — cannot forge one.
create or replace function public.audit_platform_settings_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  _note text := nullif(trim(coalesce(current_setting('luba.settings_note', true), '')), '');
  _new  jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
begin
  if _note is not null then
    _new := coalesce(_new, '{}'::jsonb) || jsonb_build_object('note', _note);
  end if;
  insert into public.audit_log (actor_id, action, table_name, record_id, old_data, new_data)
  values (
    auth.uid(), tg_op, tg_table_name,
    coalesce(_new ->> 'id', to_jsonb(old) ->> 'id'),
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    _new
  );
  return coalesce(new, old);
end;
$$;

drop trigger if exists audit_platform_settings on public.platform_settings;
create trigger audit_platform_settings after insert or update on public.platform_settings
  for each row execute function public.audit_platform_settings_change();

-- ---------------------------------------------------------------------
-- 2. The guarded write path
-- ---------------------------------------------------------------------
-- Pass only the settings being changed, as jsonb. Unknown keys are rejected, so
-- a typo fails loudly instead of silently changing nothing — a settings screen
-- that quietly ignores a field is worse than one that errors.
--
-- Values are validated by the column constraints the table already has, so
-- there is no second copy of the ranges to keep in step.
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
    -- added in later migrations; listed here because this function is the only
    -- route to any of them and it refuses keys it does not know
    'cost_release_policy', 'opening_cost_recorded'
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

  -- The note rides along on the audit row the trigger writes (see above).
  perform set_config('luba.settings_note', coalesce(trim(_note), ''), true);

  -- updated_by is set here, not by the caller: the person who writes is the
  -- person the session says is signed in.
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

comment on function public.update_platform_settings(jsonb, text) is
  'The only way to change platform_settings. Admin only; unknown keys rejected; audited.';
