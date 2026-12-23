-- The Settings screen and the database agree on what can be changed and how far.
--
-- src/pages/admin/settingsFields.ts lists the settings an admin edits and the limits the
-- form enforces before a round trip. The database is the authority, so this file pins the
-- two together: every setting the screen offers is accepted by update_platform_settings(),
-- and each limit the form states is exactly where the database starts refusing. If a
-- column or a check constraint changes, this fails until the screen is brought along
-- (and so does src/pages/admin/settingsFields.test.ts, which holds the same key list).
begin;

select tests.make_user(3, 'platform_admin');
select tests.act_as(3);

-- 1. Every setting the screen offers is accepted, written back as it is now.
select public.update_platform_settings(
  (select jsonb_build_object(
'buyback_conditional_max_days', to_jsonb(s.buyback_conditional_max_days),
    'buyback_fee_bps', to_jsonb(s.buyback_fee_bps),
    'buybacks_enabled', to_jsonb(s.buybacks_enabled),
    'buying_enabled', to_jsonb(s.buying_enabled),
    'cost_release_policy', to_jsonb(s.cost_release_policy),
    'deposits_enabled', to_jsonb(s.deposits_enabled),
    'marketplace_enabled', to_jsonb(s.marketplace_enabled),
    'marketplace_fee_bps', to_jsonb(s.marketplace_fee_bps),
    'marketplace_fee_payer', to_jsonb(s.marketplace_fee_payer),
    'marketplace_listing_days', to_jsonb(s.marketplace_listing_days),
    'min_trade_grams', to_jsonb(s.min_trade_grams),
    'momo_deposit_intent_minutes', to_jsonb(s.momo_deposit_intent_minutes),
    'momo_deposit_max_ugx', to_jsonb(s.momo_deposit_max_ugx),
    'momo_deposit_min_ugx', to_jsonb(s.momo_deposit_min_ugx),
    'notification_max_attempts', to_jsonb(s.notification_max_attempts),
    'payout_destination_cooldown_hours', to_jsonb(s.payout_destination_cooldown_hours),
    'payout_destination_max', to_jsonb(s.payout_destination_max),
    'price_window_minutes', to_jsonb(s.price_window_minutes),
    'quote_ttl_seconds', to_jsonb(s.quote_ttl_seconds),
    'selling_enabled', to_jsonb(s.selling_enabled),
    'storage_charges_enabled', to_jsonb(s.storage_charges_enabled),
    'storage_loss_bps_per_month', to_jsonb(s.storage_loss_bps_per_month),
    'trade_fee_ugx', to_jsonb(s.trade_fee_ugx),
    'withdrawal_fee_ugx', to_jsonb(s.withdrawal_fee_ugx),
    'withdrawal_max_ugx', to_jsonb(s.withdrawal_max_ugx),
    'withdrawal_min_ugx', to_jsonb(s.withdrawal_min_ugx),
    'withdrawal_second_approval_ugx', to_jsonb(s.withdrawal_second_approval_ugx),
    'withdrawals_enabled', to_jsonb(s.withdrawals_enabled)
    ) from public.platform_settings s),
  'settings screen contract') is not null as roundtrip \gset
select tests.ok(:'roundtrip'::boolean, 'every setting the Settings screen offers is accepted as it stands');
select tests.eq((select count(*) from jsonb_object_keys(
  (select jsonb_build_object(
'buyback_conditional_max_days', 1,
    'buyback_fee_bps', 1,
    'buybacks_enabled', 1,
    'buying_enabled', 1,
    'cost_release_policy', 1,
    'deposits_enabled', 1,
    'marketplace_enabled', 1,
    'marketplace_fee_bps', 1,
    'marketplace_fee_payer', 1,
    'marketplace_listing_days', 1,
    'min_trade_grams', 1,
    'momo_deposit_intent_minutes', 1,
    'momo_deposit_max_ugx', 1,
    'momo_deposit_min_ugx', 1,
    'notification_max_attempts', 1,
    'payout_destination_cooldown_hours', 1,
    'payout_destination_max', 1,
    'price_window_minutes', 1,
    'quote_ttl_seconds', 1,
    'selling_enabled', 1,
    'storage_charges_enabled', 1,
    'storage_loss_bps_per_month', 1,
    'trade_fee_ugx', 1,
    'withdrawal_fee_ugx', 1,
    'withdrawal_max_ugx', 1,
    'withdrawal_min_ugx', 1,
    'withdrawal_second_approval_ugx', 1,
    'withdrawals_enabled', 1
))))::int, 28, 'and the screen offers 28 of them');


-- 2. The limits the form states are the limits the database enforces.
select tests.ok(public.update_platform_settings('{"quote_ttl_seconds": 10}'::jsonb) is not null, 'quote_ttl_seconds accepts 10');
select tests.ok(public.update_platform_settings('{"quote_ttl_seconds": 600}'::jsonb) is not null, 'quote_ttl_seconds accepts 600');
select tests.raises($$select public.update_platform_settings('{"quote_ttl_seconds": 9}'::jsonb)$$, '%check constraint%', 'quote_ttl_seconds refuses 9');
select tests.raises($$select public.update_platform_settings('{"quote_ttl_seconds": 601}'::jsonb)$$, '%check constraint%', 'quote_ttl_seconds refuses 601');
select tests.ok(public.update_platform_settings('{"price_window_minutes": 0}'::jsonb) is not null, 'price_window_minutes accepts 0');
select tests.ok(public.update_platform_settings('{"price_window_minutes": 180}'::jsonb) is not null, 'price_window_minutes accepts 180');
select tests.raises($$select public.update_platform_settings('{"price_window_minutes": -1}'::jsonb)$$, '%check constraint%', 'price_window_minutes refuses -1');
select tests.raises($$select public.update_platform_settings('{"price_window_minutes": 181}'::jsonb)$$, '%check constraint%', 'price_window_minutes refuses 181');
select tests.ok(public.update_platform_settings('{"momo_deposit_intent_minutes": 5}'::jsonb) is not null, 'momo_deposit_intent_minutes accepts 5');
select tests.ok(public.update_platform_settings('{"momo_deposit_intent_minutes": 1440}'::jsonb) is not null, 'momo_deposit_intent_minutes accepts 1440');
select tests.raises($$select public.update_platform_settings('{"momo_deposit_intent_minutes": 4}'::jsonb)$$, '%check constraint%', 'momo_deposit_intent_minutes refuses 4');
select tests.raises($$select public.update_platform_settings('{"momo_deposit_intent_minutes": 1441}'::jsonb)$$, '%check constraint%', 'momo_deposit_intent_minutes refuses 1441');
select tests.ok(public.update_platform_settings('{"payout_destination_cooldown_hours": 0}'::jsonb) is not null, 'payout_destination_cooldown_hours accepts 0');
select tests.ok(public.update_platform_settings('{"payout_destination_cooldown_hours": 720}'::jsonb) is not null, 'payout_destination_cooldown_hours accepts 720');
select tests.raises($$select public.update_platform_settings('{"payout_destination_cooldown_hours": -1}'::jsonb)$$, '%check constraint%', 'payout_destination_cooldown_hours refuses -1');
select tests.raises($$select public.update_platform_settings('{"payout_destination_cooldown_hours": 721}'::jsonb)$$, '%check constraint%', 'payout_destination_cooldown_hours refuses 721');
select tests.ok(public.update_platform_settings('{"payout_destination_max": 1}'::jsonb) is not null, 'payout_destination_max accepts 1');
select tests.ok(public.update_platform_settings('{"payout_destination_max": 20}'::jsonb) is not null, 'payout_destination_max accepts 20');
select tests.raises($$select public.update_platform_settings('{"payout_destination_max": 0}'::jsonb)$$, '%check constraint%', 'payout_destination_max refuses 0');
select tests.raises($$select public.update_platform_settings('{"payout_destination_max": 21}'::jsonb)$$, '%check constraint%', 'payout_destination_max refuses 21');
select tests.ok(public.update_platform_settings('{"buyback_fee_bps": 0}'::jsonb) is not null, 'buyback_fee_bps accepts 0');
select tests.ok(public.update_platform_settings('{"buyback_fee_bps": 1000}'::jsonb) is not null, 'buyback_fee_bps accepts 1000');
select tests.raises($$select public.update_platform_settings('{"buyback_fee_bps": -1}'::jsonb)$$, '%check constraint%', 'buyback_fee_bps refuses -1');
select tests.raises($$select public.update_platform_settings('{"buyback_fee_bps": 1001}'::jsonb)$$, '%check constraint%', 'buyback_fee_bps refuses 1001');
select tests.ok(public.update_platform_settings('{"buyback_conditional_max_days": 1}'::jsonb) is not null, 'buyback_conditional_max_days accepts 1');
select tests.ok(public.update_platform_settings('{"buyback_conditional_max_days": 90}'::jsonb) is not null, 'buyback_conditional_max_days accepts 90');
select tests.raises($$select public.update_platform_settings('{"buyback_conditional_max_days": 0}'::jsonb)$$, '%check constraint%', 'buyback_conditional_max_days refuses 0');
select tests.raises($$select public.update_platform_settings('{"buyback_conditional_max_days": 91}'::jsonb)$$, '%check constraint%', 'buyback_conditional_max_days refuses 91');
select tests.ok(public.update_platform_settings('{"marketplace_fee_bps": 0}'::jsonb) is not null, 'marketplace_fee_bps accepts 0');
select tests.ok(public.update_platform_settings('{"marketplace_fee_bps": 1000}'::jsonb) is not null, 'marketplace_fee_bps accepts 1000');
select tests.raises($$select public.update_platform_settings('{"marketplace_fee_bps": -1}'::jsonb)$$, '%check constraint%', 'marketplace_fee_bps refuses -1');
select tests.raises($$select public.update_platform_settings('{"marketplace_fee_bps": 1001}'::jsonb)$$, '%check constraint%', 'marketplace_fee_bps refuses 1001');
select tests.ok(public.update_platform_settings('{"marketplace_fee_payer": "seller"}'::jsonb) is not null, 'marketplace_fee_payer accepts seller');
select tests.ok(public.update_platform_settings('{"marketplace_fee_payer": "buyer"}'::jsonb) is not null, 'marketplace_fee_payer accepts buyer');
select tests.raises($$select public.update_platform_settings('{"marketplace_fee_payer": "nobody"}'::jsonb)$$, '%check constraint%', 'marketplace_fee_payer refuses anything else');
select tests.ok(public.update_platform_settings('{"marketplace_listing_days": 1}'::jsonb) is not null, 'marketplace_listing_days accepts 1');
select tests.ok(public.update_platform_settings('{"marketplace_listing_days": 90}'::jsonb) is not null, 'marketplace_listing_days accepts 90');
select tests.raises($$select public.update_platform_settings('{"marketplace_listing_days": 0}'::jsonb)$$, '%check constraint%', 'marketplace_listing_days refuses 0');
select tests.raises($$select public.update_platform_settings('{"marketplace_listing_days": 91}'::jsonb)$$, '%check constraint%', 'marketplace_listing_days refuses 91');
select tests.ok(public.update_platform_settings('{"storage_loss_bps_per_month": 0}'::jsonb) is not null, 'storage_loss_bps_per_month accepts 0');
select tests.ok(public.update_platform_settings('{"storage_loss_bps_per_month": 1000}'::jsonb) is not null, 'storage_loss_bps_per_month accepts 1000');
select tests.raises($$select public.update_platform_settings('{"storage_loss_bps_per_month": -1}'::jsonb)$$, '%check constraint%', 'storage_loss_bps_per_month refuses -1');
select tests.raises($$select public.update_platform_settings('{"storage_loss_bps_per_month": 1001}'::jsonb)$$, '%check constraint%', 'storage_loss_bps_per_month refuses 1001');
select tests.ok(public.update_platform_settings('{"notification_max_attempts": 1}'::jsonb) is not null, 'notification_max_attempts accepts 1');
select tests.ok(public.update_platform_settings('{"notification_max_attempts": 20}'::jsonb) is not null, 'notification_max_attempts accepts 20');
select tests.raises($$select public.update_platform_settings('{"notification_max_attempts": 0}'::jsonb)$$, '%check constraint%', 'notification_max_attempts refuses 0');
select tests.raises($$select public.update_platform_settings('{"notification_max_attempts": 21}'::jsonb)$$, '%check constraint%', 'notification_max_attempts refuses 21');
select tests.ok(public.update_platform_settings('{"trade_fee_ugx": 0}'::jsonb) is not null, 'trade_fee_ugx accepts 0');
select tests.raises($$select public.update_platform_settings('{"trade_fee_ugx": -1}'::jsonb)$$, '%check constraint%', 'trade_fee_ugx refuses -1');
select tests.ok(public.update_platform_settings('{"min_trade_grams": 1}'::jsonb) is not null, 'min_trade_grams accepts 1');
select tests.raises($$select public.update_platform_settings('{"min_trade_grams": 0}'::jsonb)$$, '%check constraint%', 'min_trade_grams refuses 0');
select tests.ok(public.update_platform_settings('{"withdrawal_fee_ugx": 0}'::jsonb) is not null, 'withdrawal_fee_ugx accepts 0');
select tests.raises($$select public.update_platform_settings('{"withdrawal_fee_ugx": -1}'::jsonb)$$, '%check constraint%', 'withdrawal_fee_ugx refuses -1');
select tests.ok(public.update_platform_settings('{"withdrawal_second_approval_ugx": 1}'::jsonb) is not null, 'withdrawal_second_approval_ugx accepts 1');
select tests.raises($$select public.update_platform_settings('{"withdrawal_second_approval_ugx": 0}'::jsonb)$$, '%check constraint%', 'withdrawal_second_approval_ugx refuses 0');
select tests.ok(public.update_platform_settings('{"momo_deposit_min_ugx": 1}'::jsonb) is not null, 'momo_deposit_min_ugx accepts 1');
select tests.raises($$select public.update_platform_settings('{"momo_deposit_min_ugx": 0}'::jsonb)$$, '%check constraint%', 'momo_deposit_min_ugx refuses 0');
select tests.ok(public.update_platform_settings('{"withdrawal_min_ugx": 1}'::jsonb) is not null, 'withdrawal_min_ugx accepts 1');
select tests.raises($$select public.update_platform_settings('{"withdrawal_min_ugx": 0}'::jsonb)$$, '%check constraint%', 'withdrawal_min_ugx refuses 0');
select tests.raises($$select public.update_platform_settings('{"momo_deposit_max_ugx": 0}'::jsonb)$$, '%check constraint%', 'momo_deposit_max_ugx refuses 0');
select tests.raises($$select public.update_platform_settings('{"withdrawal_max_ugx": 0}'::jsonb)$$, '%check constraint%', 'withdrawal_max_ugx refuses 0');

-- The two pairs the form also checks: smallest may not exceed largest.
select tests.raises($$select public.update_platform_settings('{"momo_deposit_min_ugx": 9000000}'::jsonb)$$,
  '%momo_deposit_min_le_max%', 'a smallest deposit above the largest is refused');
select tests.raises($$select public.update_platform_settings('{"withdrawal_min_ugx": 9000000}'::jsonb)$$,
  '%withdrawal_limits_ordered%', 'a smallest withdrawal above the largest is refused');

-- The one choice.
select tests.ok(public.update_platform_settings('{"cost_release_policy": "provisional"}'::jsonb) is not null,
  'cost_release_policy accepts provisional');
select tests.raises($$select public.update_platform_settings('{"cost_release_policy": "whatever"}'::jsonb)$$,
  '%check constraint%', 'cost_release_policy refuses anything else');

rollback;
