# Luba Platform — Codebase Analysis

**Repo:** `github.com/luba-trading/luba-platform` · **Branch:** `main` @ `2673abf` · **Analyzed:** 11 December 2026 (refreshed from `15b15f0`)

---

## 1. What the project is

Luba is a commodity trading platform for real agricultural commodities in Uganda. Investors fund a UGX wallet, buy and sell produce by kilogram, hold stock in regional hubs, or collect it physically. Farmers deliver stock to hubs, hub managers record movements, and admins publish prices twice daily (09:00 / 21:00 Kampala time).

**Roles:** `investor`, `corporate_investor`, `farmer`, `hub_manager`, `platform_admin`, `marketing_agent`, `bulk_buyer`, `auditor` — enforced via Postgres RLS helpers, never client claims.

### 1.1 Brand & market context (from the proposal and campaign materials)

- **Two marks, one identity:** "Luba Modern Market — Trade Smart. Grow Together." fronts the platform and technical proposal; the "Luba Trading" flame/leaf monogram carries the campaign creative. Green palette throughout; web presence at `www.lubacommoditytrading.com`.
- **Positioning:** safe, transparent investment in *real* commodities — "Safe Investments. Real Commodities." / "Empowering Farmers. Building Communities." / "Growing Wealth Together." Target audience spans retail investors and youth seeking income, plus long-term farmer–customer relationships.
- **Commodity focus in campaigns:** maize, beans, rice, coffee, groundnuts (the `commodities` table is admin-seeded, so new crops are data, not code).
- **Proposal scope:** web-based system, desktop/laptop browser, 6-month timeline to a live system; core loop is Register → Verify (KYC) → Fund Wallet → Buy/Sell → Storage in verified regional hubs → Track Portfolio → Withdraw/Collect.
- **The proposal's own system cycle** (register & verify → fund wallet → buy → hub stock update → sell/collect → withdraw → track portfolio) maps almost exactly onto the implemented flows — the codebase is faithfully building the deck.

## 2. Stack

| Layer | Technology |
|---|---|
| Frontend | React 19 + TypeScript, Vite 8, MUI 7, React Router 7 |
| Backend | Supabase: Postgres, RLS, `SECURITY DEFINER` RPCs, Storage, pg_cron, Edge Functions (`dispatch-notifications`, `check-price-windows`) |
| Build | `tsc -b` + `vite build`; CI also runs lint and the SQL test suite |

## 3. Architecture principles (from `CLAUDE.md`, consistently upheld)

- **Ledger-first:** every money and stock change is an append-only ledger entry.
- **No client-side mutations of money/stock:** changes happen only through single-transaction `SECURITY DEFINER` functions.
- **Integer-only money:** UGX `bigint`, grams `bigint` — no floating point anywhere in the value path.
- **Idempotency:** mutating flows take `client_request_id` (UUID generated once per form mount) so double-taps/retries can't duplicate work.
- **Short-lived quotes:** trade prices lock for a countdown window; expired quotes are swept on the next quote request.
- **Full audit:** `audit_log` records who did what; ledger/trade/price-history/audit tables have append-only triggers blocking `UPDATE`/`DELETE`.

## 4. Database layer (34 migrations)

| Migration | Purpose |
|---|---|
| `20261210120000_foundation` | profiles, roles, commodities, hubs, hub_managers, double-entry money ledger, holdings ledger, stock ledger, audit log, append-only triggers, new-user wallet, system accounts, RLS |
| `20261210130000_core_functions` | platform settings, price publishing, farmer deliveries, MoMo deposit confirm, bank deposit proof, trade quotes, buy/sell execution, read helpers |
| `20261210140000_kyc` | private storage buckets, KYC submissions/documents, immutable declared details, one pending submission per investor, unique approved NIN/passport, profile status guard, submit/review |
| `20261210150000_quote_expiry_fix` | expired quotes swept to `expired` when a new quote is requested |
| `20261211090000_withdrawal_account_type` | withdrawal destination typed as MoMo vs bank |
| `20261211090100_prices_and_withdrawals` | price window enforcement (09:00/21:00 ± `price_window_minutes`, emergency override + note outside it); withdrawal hold → approve → pay flow with second approval above UGX 1,000,000; defaults fee 0, min 5,000, max 5,000,000 |
| `20261211120000_stock_lots` | replaces two stock ledgers with `stock_lots` + `lot_movements`; owner kinds `luba | farmer | investor`; states `available | reserved | quarantined | in_transit`; oldest-lots-first allocation; consignment recorded but not sellable; admin-only quarantine; legacy ledgers renamed `legacy_*` with opening balances |
| `20261211150000_hub_screens` | idempotent `receive_delivery` / `resolve_quarantine`; `list_farmers`, `list_hub_lots`, `list_quarantined_lots` |
| `20261211180000_collections` | reserve → approve → release flow with 6-digit code, 5 wrong codes → lock; cancel/reject returns stock; no collection fee, no partial pickups |
| `20261211200000_review_bank_deposit_self_guard` | admin cannot review their own bank deposit |
| `20261211210000_farmers` | farmers are rows in `public.farmers` (not auth profiles); nullable `user_id` for future login; owner_id validated by trigger; unique phones; `register_farmer`/`update_farmer` |
| `20261211220000_kyc_phone` | `submit_kyc` accepts phone; profile phone from sign-up or KYC; approved corporate applicants gain `corporate_investor` |
| `20261211230000_withdrawal_payout_separation` | The admin who approved a withdrawal (first or second) cannot record its payout — every withdrawal now involves at least two admins |
| `20261211240000_payout_destinations` | Saved payout destinations (`payout_destinations`, append-only + soft-remove); new destinations wait a cooldown (default 24 h, max 5, configurable in `platform_settings`); `request_withdrawal` takes a destination id and the free-text signature is dropped; destination details are copied onto the request so later removal never changes an old payout |
| `20261211240100_notifications` | Outbox for SMS and email; KYC, deposit and withdrawal outcomes queue in the same transaction; dispatcher functions with retry backoff; `notification_outbox_problems` view |
| `20261211240200_price_window_check` | Every admin is alerted once per slot when a 09:00 or 21:00 window closes with an active commodity unpriced |
| `20261211240300_storage_charge_types` | Adds the `storage_charge` entry and account type |
| `20261211240400_storage_loss_cost_basis` | Cost basis (`lot_costs`, `lot_cost_movements`, `lot_cost_balances`), daily storage loss, monthly storage charge, exceptional-loss posting, `get_investor_portfolio()` with realised and unrealised P&L |
| `20261211240500_schedules` | pg_cron jobs: price alerts (5 min), storage loss (daily), storage charges (monthly), notification dispatcher (1 min, once the Vault secrets exist) |
| `20261211240600_collection_trade_notifications` | Collection and trade messages; receipt reference derived from the journal entry; `get_my_receipts()` |
| `20261211240700_platform_settings_lockdown` | `platform_settings` is read-only to clients; `update_platform_settings()` is the one audited write path |
| `20261211240800_monthly_statement` | Money, produce and summary for a Kampala calendar month, with balances as at month end |
| `20261211240900_farmer_payee` | A consignment farmer gets a payable account on first delivery, with or without a login |
| `20261211241000_farmer_prices` | Append-only, effective-dated farmer prices, recorded with `set_farmer_price()` |
| `20261211241100_uncosted_holdings` | `cost_release_policy` (`strict` or `provisional`) so stock bought before cost basis existed cannot stop sales, collections or the storage-loss run; `set_opening_cost()` and the reports that find such holdings |
| `20261211241200_hub_payables_screen` | Per-lot consignment payables at one hub |
| `20261211241300_integer_division` | Fixes a rounding bug that made every farmer payout UGX 1 over |
| `20261211241400_farmer_payout` | Paying a farmer: request, approval by a different admin, then recording the transfer; buying produce out of consignment |
| `20261211241500_farmer_self_visibility` | A farmer can read their own `farmers` row |
| `20261211241600_account_status` | Active, restricted, suspended and closed accounts with per-activity restrictions; changes need a reason and are kept in an append-only history; restrictions are enforced by triggers where quotes, withdrawal requests and collection requests are created |
| `20261211241700_admin_reports` | Read-only reports for admins and auditors: inventory, revenue, trade volume, KYC audit trail |
| `20261211241800_farmer_payout_notifications` | Farmers are told by SMS when money is sent or a payment is cancelled; the outbox can address a farmer with no account |
| `20261211241900_role_maker_checker` | Granting or revoking a role needs a request and a different admin to approve |
| `20261211242000_last_admin_guard` | The last admin cannot be suspended, closed or deactivated |

### Key flows (server-side)

- **Deposit (bank):** investor uploads proof to private `deposit-proofs` bucket → `submit_bank_deposit` (unique bank reference) → admin `review_bank_deposit` (self-review blocked) → double-entry credit.
- **Withdrawal:** investor saves a payout destination (KYC-approved, idempotent, normalised MoMo/bank details) → `request_withdrawal` holds amount + fee in `withdrawal_payable` against a *saved* destination after its cooldown → `pending → approved → paid | failed` or `pending → rejected | cancelled`; second admin required above UGX 1M; **the approving admin cannot record the payout** (two-admin minimum); rejection/failure returns money.
- **Trade:** `create_trade_quote` (sweeps expired quotes, locks price) → `execute_trade_quote` in one transaction: money ledger + lot allocation oldest-first.
- **Collection:** `request_collection` reserves lots oldest-first, returns 6-digit code → admin approves → hub manager `release_collection` verifies code (5 failures → lock) → stock leaves hub.
- **Quarantine:** receiver cannot decide their own lot; admin `resolve_quarantine` releases (to available/farmer consignment) or rejects (leaves records), partial quantities allowed, note required.
- **Notifications:** an event queues an outbox row in the same transaction as the change (so a retry cannot send twice); `dispatch-notifications` claims due rows every minute and sends email (Resend or webhook) and SMS (webhook); failures back off and end up in `notification_outbox_problems`.
- **Account status:** `set_account_status` (admin, reason required, never your own account) writes the history row and the profile together; restrictions are checked where a quote, withdrawal request or collection request is created, and again when a quote is executed. Suspended and closed accounts lose all roles.
- **Roles:** an admin requests a grant or revocation with a reason; a different admin approves it. The last admin cannot be suspended, closed or deactivated.
- **Farmer payout:** request, approval by a different admin, then recording the transfer once the money has been sent by hand; the farmer is told by SMS.
- **Storage loss and charges:** `post_daily_storage_loss` and `post_storage_charges` run on pg_cron; cost leaves the holding with the grams, so realised and unrealised P&L stay separate from cash.
## 5. Frontend structure

```
src/
├── app/App.tsx            Routes: sign-in; investor (home, market, wallet, portfolio, receipts, statement, kyc);
│                          farmer (/farmer); hub; admin (deposits, withdrawals, collections, farmers, kyc, roles,
│                          prices, quarantine, users, reports)
├── auth/                  AuthProvider (profile, roles, account status), RequireAuth, RequireRole, 15-min idle sign-out
├── lib/                   supabase client, types, format (UGX/kg), accountStatus, csv (formula-safe export),
│                          useWallet, useMarketData, useCollections, usePortfolio, useStatement, depositInstructions
├── demo/                  Fixture-backed stand-in for the Supabase client (npm run demo); never in a production build
├── theme.ts, print.css    MUI theme; print styles for the Statement
└── pages/
    ├── SignIn, Dashboard, Market, Wallet, Kyc            Investor core
    ├── Portfolio, Receipts, Statement                    Cost, P&L, per-movement receipts, printable month
    ├── FarmerAccount                                     A farmer's deliveries, what is owed, payments
    ├── DepositDialog, WithdrawDialog, AddDestinationDialog, TradeDialog, CollectDialog
    ├── admin/             Deposits, Withdrawals (two-admin UX), Kyc, Prices, Quarantine, Collections,
    │                      FarmerPayouts, RoleRequests, Users (status and restrictions), Reports (inventory,
    │                      revenue, KYC audit trail; CSV), ProofDialog (signed URLs, 120 s)
    └── hub/               Hub (stock, deliveries, collections, consignment payables), ReceiveDialog,
                           ReleaseDialog (code entry), RegisterFarmerDialog, FarmerPriceDialog
```

## 6. Security posture

**Strengths**
- RLS on every table; roles derived from `user_roles` server-side only.
- Money and stock mutations only through `SECURITY DEFINER` functions in single transactions.
- Append-only triggers on ledger, trade, price-history, audit and account-status history tables.
- Private storage buckets; files reached only through short-lived (120 s) signed URLs.
- Maker-checker on bank deposits, withdrawals, farmer payouts and role grants; the approver of a withdrawal cannot record its payout.
- The last admin cannot be removed by any route, and `platform_settings` can change only through one audited function.
- Account restrictions are enforced where the row is created, so no function can skip them.
- Idempotency keys on state-changing flows; idle sign-out and screen-level role guards.
- CSV exports neutralise values that would run as spreadsheet formulas.

**Gaps and risks**
1. **No live delivery verified.** Email is wired and SMS goes through a webhook, but no aggregator is chosen and nothing has been sent in a real environment. Investors are not told when a price is published; only admins are alerted when a window is missed.
2. **No Mobile Money integration.** `confirm_momo_deposit` exists for a callback, but there is no aggregator and no callback function; the only Edge Functions are `dispatch-notifications` and `check-price-windows`. Deposits are bank transfers with proof; payouts are recorded by hand.
3. **Prices are still published by a person.** The scheduler alerts admins when a window is missed; it does not publish.
4. **Cost basis for older holdings is an open decision.** `cost_release_policy` defaults to `strict`; `provisional` lets a sale through at zero cost and overstates profit until the holding is costed.
5. **Staging, UAT and security review are not evidenced.** CI runs the SQL suite (21 files, 488 checks), lint and the build; local PostgreSQL with a stub is not a Supabase branch.
6. **Anon key in `.env.example`** points at a real project URL. That is fine for a publishable key, but it makes RLS the only barrier.
7. **No explicit rate limiting** in the repo for OTP sign-in or quote creation; Supabase Auth defaults apply.
8. **Single-bundle build (537 kB, 166 kB gzip)** triggers Vite's size warning; admin and hub routes could be lazy-loaded.
9. **`audit_log` coverage** depends on each table having the trigger or each function writing an entry.
10. **Reports are admin-only in the app.** The database functions already admit auditors, but there is no auditor portal.

## 7. Code quality assessment

- **Consistency: high.** Dialogs that change state mount only while open with a fresh request id, and admin queues follow the same load, act, refresh pattern with a stale-data path.
- **Type safety: high.** Strict TypeScript and shared `types.ts`; casts only at the Supabase boundary.
- **Validation: dual-layer.** The client mirrors database rules as a convenience; the database is the authority.
- **Tests: broad.** The SQL suite covers permissions, idempotency, failure paths and conservation of money and stock, and each new rule has a test file.
- **Minor nits (checked at `2673abf`):**
  - `Prices.tsx` toggles `commodities.is_active` with a direct `update()` from the client, the one place configuration bypasses an RPC.
  - Wallet's `canWithdraw` compares the balance with the fee only; the server enforces the real limits, so this only affects button state.

## 8. Proposal promises vs. current implementation

| Proposal promise | Status |
|---|---|
| Easy registration and KYC | ✅ Email OTP sign-in, NIN/passport KYC, corporate path (phone OTP at sign-up is not built) |
| Digital wallet | ✅ Bank-proof deposits; MoMo and bank withdrawals with two-admin control |
| Live trading | ✅ Quote-locked buy and sell over published prices |
| Portfolio monitoring | ✅ Holdings, cost basis, realised and unrealised P&L, storage charges, receipts; refresh on load, not push |
| Storage in regional hubs | ✅ Lots, hub screens, quarantine, collections with codes, scheduled storage loss |
| Withdraw funds / collect stock | ✅ Both end to end (payouts are recorded by hand) |
| User and KYC management | ✅ KYC review, plus account status and restrictions with history |
| Notifications (email and SMS) | ⚠️ Queued, scheduled and retried; email wired, SMS by webhook only; nothing verified live; no investor price alerts |
| Reports and analytics | ⚠️ Inventory, revenue and KYC audit trail with CSV, and a printable monthly statement; no generated PDF, movement or throughput reports, dispatch log or management dashboard |
| Farmer login | ⚠️ A `/farmer` page shows deliveries, what is owed and payments; farmers still need an account linked by staff |
| Farmer settlement | ⚠️ Request, different-admin approval and recorded payout, with an SMS to the farmer; the money is sent by hand |
| Auditor read-only views | ⚠️ Role and report functions exist; no auditor portal |
| Mobile Money deposits and payouts | ❌ No aggregator or callback |
| Marketing agent (refer and earn) | ❌ Role only; deferred in the business decisions |
| Bulk buyer (bulk offers) | ❌ Role only |
| 2FA and "end-to-end encryption" | ⚠️ Email OTP, RLS and private buckets; no TOTP |
| Real-time sync across modules | ⚠️ Single-transaction RPCs keep data consistent; the UI is reload-based |

**Reading:** everything money- and stock-critical in the proposal is built, and the layer around it has caught up: notifications, cost basis and P&L, farmer settlement, account controls and admin reports. What remains is mostly outside the repository (choosing a Mobile Money aggregator and an SMS provider, staging, UAT, a security review) plus the growth features: marketplace, buy-back, bulk buyers, referrals.

**Tests (verified passing at `2673abf`):** 21 SQL test files, 488 checks.
- `01`–`04`: ledger, withdrawals, payout destinations, trading.
- `05`, `06`, `08`, `09`: notifications, price-window alerts, schedules, collection and trade messages.
- `07`, `11`, `14`: storage loss and cost basis, monthly statement, uncosted holdings.
- `10`: platform settings lockdown.
- `12`, `13`, `15`, `16`, `19`: farmer payee, prices, payout amounts, payouts, farmer notifications.
- `17`, `18`: account status and restrictions, admin reports.
- `20`, `21`: role maker-checker, last-admin guard.

## 9. Summary verdict

A disciplined Phase 1 platform. The ledger-first, integer-only, idempotent, RLS-enforced design is followed closely in SQL and TypeScript, and recent work has hardened the places where one person could do too much: withdrawals, farmer payouts, role grants, the last admin and platform settings each now need a second person or a guard.

The highest-value next steps, in order:
1. **Choose and verify the delivery and payment providers:** an SMS aggregator behind the webhook, and a Mobile Money aggregator with a verified callback and reconciliation.
2. **Decide the cost basis of pre-existing holdings** and the `cost_release_policy` to run at launch.
3. **Tell investors about price changes**, and decide whether prices stay a human action.
4. **Staging, UAT and a security review**, including RLS tested with each role.
5. **An auditor portal** on the report functions that already exist, and per-hub movement and throughput reports.
6. **Route-level code splitting** to clear the bundle warning.
