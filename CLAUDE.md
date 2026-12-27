# Luba Commodity Trading Platform

Web platform for trading real agricultural commodities in Uganda. Investors fund a UGX wallet, buy and sell commodities by the kg, and keep them in physical regional hubs or collect them. Farmers deliver stock to hubs; hub managers record deliveries and collections; admins publish prices twice daily (9:00 and 21:00).

Owner: Luba (client). Lead developer: Chris Mwanja. This code is company property — keep it clean and handover-ready.

## Stack
- Frontend: React + TypeScript (Vite), mobile-first responsive. Most users are on phones.
- Backend: Supabase (Postgres, RLS, Edge Functions, Storage for KYC documents).
- Payments: Mobile Money (MTN MoMo, Airtel Money) via an aggregator (TBD); bank deposits via proof upload + admin approval.
- Dev machine: Windows, PowerShell (no bash/WSL). Supabase CLI via `npx --yes supabase@2.114.0`.

## Core architecture rules (non-negotiable)
1. **Ledger first.** Two append-only ledgers are the source of truth:
   - Money: double-entry entries (investor wallets, fees, farmer payables, withdrawals payable, MoMo/bank clearing).
   - Stock: `lot_movements`, grams per lot (batch) per owner (`luba`, `farmer` for consignment, `investor`) per state (`available`, `reserved`, `quarantined`, `in_transit`). Every kilogram belongs to a lot in `stock_lots`. Ownership and state changes are paired rows sharing a `movement_group`; no bucket may go negative. Investor trades move ownership oldest lot first. `legacy_stock_movements` / `legacy_holding_movements` are history only.
2. **No UPDATE or DELETE on ledger, trade, price-history or audit tables.** Corrections are new reversing entries. Enforce with triggers and revoked privileges.
3. **Every money or stock change is one Postgres function** (SECURITY DEFINER, single transaction, row locks with `FOR UPDATE`). The client never writes to money or stock tables directly.
4. **Integers only for amounts.** UGX as `bigint` (whole shillings). Weight as `bigint` grams. Never floats.
5. **Idempotency.** Payment callbacks and order submissions carry an idempotency key with a unique constraint, so a retried request never double-credits or double-trades.
6. **Quote locking.** Buy/sell uses a short-lived price quote; the trade executes at the quoted price or fails if the quote has expired.
7. **Every action is audited** (who, what, when, before/after) in an append-only audit log.

## Roles
investor, corporate_investor, farmer, hub_manager, platform_admin, marketing_agent, bulk_buyer, auditor (read-only). Enforce in RLS with helper functions; never trust role claims from the client.

Staff (`platform_admin`, `hub_manager`, `auditor`) never trade and never hold `investor`, `corporate_investor` or `bulk_buyer`. The database enforces it (`_assert_not_staff`, the `guard_staff_roles` trigger on `user_roles`); `src/lib/roles.ts` mirrors the list for the screens. Withdrawals and collections stay open so nobody is stranded. See `docs/BUSINESS_DECISIONS.md` section 11.3.

## Conventions
- All schema changes are migrations in `supabase/migrations/`. Never change the database by hand.
- Name a new migration with the current Kampala time (`docs/MIGRATION_NAMES.md`). Never use a future date, and date changelog entries the same way.
- Verify against the live database state before writing a migration that depends on existing objects.
- **Grant explicitly.** Supabase no longer gives `anon` / `authenticated` / `service_role` access to new tables and views in `public`. Every migration that creates one must say who can read or write it (`grant select ... to authenticated`; `anon` gets nothing). The SQL test stub grants nothing by default, so a forgotten grant fails in CI; `supabase/tests/24_data_api_grants.sql` pins the maximum.
- Deliver changes as git patches (applied with `git apply --ignore-whitespace`), not full replacement files.
- Secrets live in `.env.local` (git-ignored) and Supabase secrets. Never commit keys. Never put the service-role key in frontend code.
- Commit at logical checkpoints with clear messages.
- Staff screens are lazy-loaded in `App.tsx`; ask for input with `usePrompt()`, not `window.prompt`.
- Keep `docs/HANDOVER.md` and `docs/RUNBOOK.md` current in the same commit as the change.

## Business decisions
`docs/BUSINESS_DECISIONS.md` is the working record of agreed business decisions, deferred features and open matters. Read it before designing any feature. Only items marked **Agreed** are confirmed; anything under "Matters still open" (section 12) or not covered there must be asked, not assumed. If existing code or schema conflicts with an agreed decision, flag it rather than silently changing either. When a new decision is agreed, update that document in the same commit as the code it affects.

Still open beyond that document:
- Launch commodities (likely maize and beans first).
- Exact storage-loss allowances and charge rates per commodity.

## Phase 1 (MVP) scope
Investor registration with OTP and manual KYC review; wallet with MoMo and bank-proof deposits; withdrawals to MoMo or bank with admin approval (two admins above a threshold); admin price publishing; buy/sell; hub stock in/out; portfolio view; PDF statement; audit log.
