-- =====================================================================
-- Luba: a money entry type for the monthly storage charge
--
-- Kept in its own migration because PostgreSQL will not let a new enum value
-- be used in the same transaction that adds it (same reason as
-- 20261210214408_withdrawal_account_type).
--
--   storage_charge  debit the investor's wallet, credit fee_revenue
--                   (account_type: storage_charge, credit-normal, so the
--                   platform's storage income is a revenue account like fees)
-- =====================================================================

alter type public.journal_entry_type add value if not exists 'storage_charge';

alter type public.money_account_type add value if not exists 'storage_charge';
