-- =====================================================================
-- Luba Commodity Trading Platform — 0006 Withdrawal account type
--
-- A new enum value cannot be used in the transaction that adds it, so
-- it gets its own migration. 0007 creates the account and uses it.
-- =====================================================================

alter type public.money_account_type add value if not exists 'withdrawal_payable';
