# Luba Platform — Codebase Analysis

> **Historical snapshot** of commit `39caa2a` (13 December 2026). File sizes, test counts and gaps have changed since; see [docs/HANDOVER.md](docs/HANDOVER.md).

**Repo:** `github.com/luba-trading/luba-platform` · **Branch:** `main` @ `39caa2a` · **Analyzed:** 13 December 2026 (refreshed from `2673abf`)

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
| Frontend | React 19 + TypeScript 6, Vite 8, MUI 9, React Router 7 |
| Backend | Supabase: Postgres, RLS, `SECURITY DEFINER` RPCs, Storage, pg_cron, Edge Functions (`dispatch-notifications`, `check-price-windows`) |
| Build and CI | `tsc -b` + `vite build`; CI runs lint, Vitest (15 files, 132 tests) and the SQL suite (34 files, 815 checks). A separate manual `Deploy` workflow applies migrations to staging or production after a typed confirmation |

## 3. Architecture principles (from `CLAUDE.md`, consistently upheld)

- **Ledger-first:** every money and stock change is an append-only ledger entry.
- **No client-side mutations of money/stock:** changes happen only through single-transaction `SECURITY DEFINER` functions.
- **Integer-only money:** UGX `bigint`, grams `bigint` — no floating point anywhere in the value path.
- **Idempotency:** mutating flows take `client_request_id` (UUID generated once per form mount) so double-taps/retries can't duplicate work.
- **Short-lived quotes:** trade prices lock for a countdown window; expired quotes are swept on the next quote request.
- **Full audit:** `audit_log` records who did what; ledger/trade/price-history/audit tables have append-only triggers blocking `UPDATE`/`DELETE`.

## 4. Database layer (50 migrations)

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
| `20261211242100_buyback` | Investor asks Luba to buy produce back at their price; only an admin can quote; the investor accepts. A funded offer settles at once from `platform_trading` cash (less amounts already promised); a conditional one carries a price and a deadline and lapses with nothing owed. `buyback_fee_bps` defaults to 0 |
| `20261211242200_marketplace` | Investor-to-investor listings, offers at or below the asking price, seller accept or reject. Wallet-funded; buyer and seller must hold the commodity at the same hub; fee `marketplace_fee_bps` (default 100 = 1%) charged to the buyer; cost basis moves on both sides |
| `20261211242300_explicit_data_api_grants` | Grants made explicit now that Supabase no longer gives `anon`, `authenticated` and `service_role` access to new objects; `anon` gets nothing |
| `20261211242400_service_role_function_grants` | Execute grants for the functions the Edge Functions call as `service_role` |
| `20261211242500_momo_deposit_intents` | A deposit starts as an intent with a reference; a provider callback is matched to it idempotently; unmatched, duplicate, late and wrong-amount money goes to an exception queue an admin works by hand |
| `20261211242600_momo_deposit_fixes` | Grants, matching fixes and the `luba-momo-deposit-expiry` job (every 5 minutes) for the migration above |
| `20261212120000_public_price_board` | `public_price_board()`: investor buy and sell prices for the landing page, the only price data `anon` can read |
| `20261212130000_website_content` | One-row `site_content`; admins edit the landing page through `save_site_content()`, visitors read it through `public_site_content()` |
| `20261212140000_marketing_referrals` | Agent referral codes and sign-up attribution. "Earnings" are activated (KYC-approved) referrals times `referral_bonus_ugx` (default 0) and are calculated for display only; no ledger entry is made |
| `20261212150000_bulk_buyer_offers` | A bulk buyer submits a quantity and a price per kg; an admin moves it to under review, accepted or rejected (a note is required to decide); the buyer can cancel. Acceptance is a record: no stock is reserved and no money moves |
| `20261212160000_auditor_exports` | Read-only `report_transaction_log`, `report_notification_dispatch` and `report_bulk_offers` for admins and auditors |
| `20261212170000_price_change_notifications` | Every price publication queues one SMS and one email per active investor, idempotent per price and recipient |
| `20261212201108_reports_summary_movements` | Read-only `report_stock_movements`, `report_farmer_settlements` and `report_executive_summary` |
| `20261212203000_hub_transfers` | Inter-hub transfers: request, approve, dispatch, receive with partial receipt, close a shortfall as a discrepancy. In-transit stock is unsellable. Luba-owned stock only |
| `20261212210000_staff_do_not_trade` | Admins, hub managers and auditors cannot buy, sell, list, offer, ask for a buy-back or deposit, and cannot hold investor, corporate investor or bulk buyer roles; nobody becomes staff while money or produce is left in their account |
| `20261213100000_close_review_gaps` | A referral code can be claimed only by a new account (under 48 hours old, KYC not approved); an admin cannot decide their own bulk offer; writing off in-transit stock needs a proposal by one admin and a confirmation by a different one |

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
- **Buy-back:** `request_buyback` reserves the produce, an admin quotes (`quote_buyback`), the investor accepts. A funded offer settles in one transaction; a conditional one waits for its deadline. See gap 1: expiry is not yet scheduled.
- **Marketplace:** `create_listing` reserves the grams; a buyer at the same hub offers at or below the asking price; `accept_listing_offer` re-checks the buyer's wallet and the reservation, then moves money, fee, stock and cost basis in one transaction and supersedes competing offers.
- **Mobile Money deposit (database side):** `initiate_momo_deposit` gives the investor a reference; `reconcile_momo_deposit` credits a matching callback once; anything that does not match is queued and an admin credits it or parks it in suspense with `resolve_unmatched_deposit`. Nothing calls `reconcile_momo_deposit` yet.
- **Hub transfer:** request, approve, dispatch (grams move to `in_transit`), receive at the destination (new lot with `parent_lot_id`), partial receipt allowed. A shortfall is closed by the two-admin write-off.
- **Price publication:** inserting a `commodity_prices` row fires `_notify_price_published`, which queues an SMS and an email for every active investor in the same transaction.
- **Referrals and bulk offers:** an agent's code is stored at `/register?ref=CODE` and claimed after sign-up; a bulk buyer's offer is reviewed by an admin other than the buyer. Both are records only.
- **Staff do not trade:** `_assert_can_trade`, `_assert_not_staff` and the `guard_staff_roles` trigger stop staff trading and stop traders being made staff while anything is left in their account.

## 5. Frontend structure

```
src/
├── app/App.tsx            Routes. Public: landing page (/, /about, /how-it-works, /commodities, /contact),
│                          /sign-in, /register?ref=CODE. Investor: home, market, buyback, marketplace, kyc;
│                          wallet, portfolio, receipts, statement. Farmer (/farmer), marketing agent (/referrals),
│                          bulk buyer (/bulk-offers), auditor (/auditor), hub (/hub). Admin: deposits, withdrawals,
│                          kyc, prices, quarantine, collections, farmers, users, reports, roles, website,
│                          referrals, transfers, bulk-offers, buyback
├── auth/                  AuthProvider (profile, roles, account status, referral claim), RequireAuth,
│                          RequireRole, NotForStaff, 15-min idle sign-out
├── lib/                   supabase client, types, format (UGX/kg, Kampala dates), roles (staff list), accountStatus,
│                          csv (formula-safe export), siteContent, transferWriteOff, useWallet, useMarketData,
│                          useCollections, usePortfolio, useStatement, depositInstructions
├── demo/                  Fixture-backed stand-in for the Supabase client (npm run demo, npm run demo:check);
│                          never in a production build
├── theme.ts, print.css    MUI theme; print styles for the Statement
└── pages/
    ├── LandingPage, PriceBoard, SignIn                    Public (price board reads public_price_board())
    ├── Dashboard, Market, Wallet, Kyc                     Investor core
    ├── Portfolio, Receipts, Statement                     Cost, P&L, per-movement receipts, printable month
    ├── Buyback, Marketplace                               Ask Luba to buy back; list, offer and accept between investors
    ├── DepositDialog, WithdrawDialog, AddDestinationDialog, TradeDialog, CollectDialog
    ├── FarmerAccount, Referrals, BulkOffers               Farmer, marketing agent and bulk buyer screens
    ├── auditor/           AuditorPortal (the admin Reports screen under a read-only banner)
    ├── admin/             Deposits, Withdrawals (two-admin UX), Kyc, Prices, Quarantine, Collections,
    │                      FarmerPayouts, RoleRequests, Users, Reports (ten reports, CSV), Website,
    │                      Referrals, BulkOffers, Buyback, Transfers, TransferWriteOff, ProofDialog
    └── hub/               Hub (stock, deliveries, collections, consignment payables, transfers), ReceiveDialog,
                           ReleaseDialog (code entry), RegisterFarmerDialog, FarmerPriceDialog
```

Staff see only the screens for their work (no Home, Market or Wallet), and `NotForStaff` sends them away from the trading routes.

## 6. Security posture

**Strengths**
- RLS on every table; roles derived from `user_roles` server-side only.
- Money and stock mutations only through `SECURITY DEFINER` functions in single transactions.
- Append-only triggers on ledger, trade, price-history, audit and account-status history tables.
- Private storage buckets; files reached only through short-lived (120 s) signed URLs.
- Maker-checker on bank deposits, withdrawals, farmer payouts, role grants and transfer write-offs; the approver of a withdrawal cannot record its payout; an admin cannot decide their own bulk offer.
- Staff cannot trade, and the rule is in the database, not only the screens.
- The last admin cannot be removed by any route, and `platform_settings` can change only through one audited function.
- Account restrictions are enforced where the row is created, so no function can skip them.
- Grants are explicit, and a test (`24_data_api_grants`) pins the maximum `anon` and `authenticated` can reach.
- The only data `anon` can read is `public_price_board()` and `public_site_content()`.
- Idempotency keys on state-changing flows; idle sign-out and screen-level role guards.
- CSV exports neutralise values that would run as spreadsheet formulas.

**Gaps and risks**
1. **Buy-back and marketplace expiry is not scheduled.** `expire_buyback_matches()` and `expire_listings()` are tested and an admin may call `run_buyback_expiry()` or `run_listing_expiry()`, but no pg_cron job runs them (only price alerts, storage loss, storage charges, notification dispatch and Mobile Money expiry are scheduled), no Edge Function calls them and no screen has a button for them. A conditional buy-back past its deadline keeps the produce reserved until someone runs the function by hand; a lapsed listing drops off the market (the listing query filters on `expires_at`) but its grams stay reserved for the same reason. That is the case `BUSINESS_DECISIONS.md` section 8.3 says must not happen. The comment at the top of `20261211242100_buyback.sql` says the function "is scheduled"; it is not.
2. **No live delivery verified, and price alerts are heavy.** Email is wired and SMS goes through a webhook, but no aggregator is chosen and nothing has been sent in a real environment. Investors are now told about every price publication, with one SMS and one email per commodity to every active investor and no opt-out or frequency control. Five commodities at two windows a day is ten SMS a day to each investor, so the cost and the annoyance are both open.
3. **Mobile Money is half built.** The database side exists (intents, an idempotent matcher, an exception queue, expiry), but there is no aggregator, no callback Edge Function (the only Edge Functions are `dispatch-notifications` and `check-price-windows`), and no screen for the investor deposit or for the admin unmatched-deposit queue. Deposits are bank transfers with proof; payouts are recorded by hand.
4. **Prices are still published by a person.** The scheduler alerts admins when a window is missed; it does not publish.
5. **Cost basis for older holdings is an open decision.** `cost_release_policy` defaults to `strict`; `provisional` lets a sale through at zero cost and overstates profit until the holding is costed. There is no screen for `set_opening_cost()`.
6. **Staging, UAT and security review are not evidenced.** CI runs the SQL suite, lint, Vitest and the build; local PostgreSQL with a stub is not a Supabase branch. The `Deploy` workflow is manual, and nothing in the repository shows it has been run against staging or production.
7. **The Supabase project URL is in `.env.example`** (the key is a placeholder). The URL alone is harmless for a publishable key, but it makes RLS the only barrier.
8. **No explicit rate limiting** in the repo for OTP sign-in, quote creation or referral-code claims; Supabase Auth defaults apply.
9. **Single-bundle build (544 kB, 168 kB gzip)** triggers Vite's size warning; admin and hub routes could be lazy-loaded.
10. **`audit_log` coverage** depends on each table having the trigger or each function writing an entry.
11. **Settings have no screen.** `update_platform_settings()` is reached from the UI only through the referral-bonus screen. Fees, withdrawal limits, the approval threshold, `price_window_minutes`, `cost_release_policy` and the buy-back and marketplace fees change only by calling the function directly.
12. **Functions with no screen.** Besides the Mobile Money ones and the expiry runners above: `withdraw_listing_offer` (a buyer cannot withdraw their own offer, only a seller can reject it), `cancel_role_change`, `update_farmer`, `set_opening_cost`, `get_uncosted_holdings`, `get_cost_basis_status` and `post_exceptional_loss`.
13. **Referral bonus and bulk offers are records only.** The bonus defaults to 0 and is a calculated figure; an accepted bulk offer reserves nothing and settles nothing. Both were built while `BUSINESS_DECISIONS.md` still lists referrals as deferred and describes a fuller bulk-price workflow.

*Resolved since the last analysis:* there is now an auditor portal (the old gap 10), and investors are told about price changes (part of the old gap 1).

## 7. Code quality assessment

- **Consistency: high.** Dialogs that change state mount only while open with a fresh request id, and admin queues follow the same load, act, refresh pattern with a stale-data path.
- **Type safety: high.** Strict TypeScript and shared `types.ts`; casts only at the Supabase boundary.
- **Validation: dual-layer.** The client mirrors database rules as a convenience; the database is the authority.
- **Tests: broad.** The SQL suite covers permissions, idempotency, failure paths and conservation of money and stock, and each new rule has a test file. Vitest covers routing, role guards, forms and helpers.
- **Minor nits (checked at `39caa2a`):**
  - `Prices.tsx` toggles `commodities.is_active` with a direct `update()` from the client, the one place configuration bypasses an RPC.
  - Wallet's `canWithdraw` compares the balance with the fee only; the server enforces the real limits, so this only affects button state.
  - `20261211242100_buyback.sql` describes its expiry function as scheduled when it is not (gap 1).

## 8. Proposal promises vs. current implementation

| Proposal promise | Status |
|---|---|
| Easy registration and KYC | ✅ Email OTP sign-in, NIN/passport KYC, corporate path (phone OTP at sign-up is not built) |
| Digital wallet | ✅ Bank-proof deposits; MoMo and bank withdrawals with two-admin control |
| Live trading | ✅ Quote-locked buy and sell over published prices; staff cannot trade |
| Portfolio monitoring | ✅ Holdings, cost basis, realised and unrealised P&L, storage charges, receipts; refresh on load, not push |
| Storage in regional hubs | ✅ Lots, hub screens, quarantine, collections with codes, scheduled storage loss, transfers between hubs (Luba-owned stock) |
| Withdraw funds / collect stock | ✅ Both end to end (payouts are recorded by hand) |
| User and KYC management | ✅ KYC review, plus account status and restrictions with history |
| Selling back and investor-to-investor trading | ⚠️ Built and wallet-funded; expiry is not scheduled, and a buyer cannot withdraw an offer on screen |
| Notifications (email and SMS) | ⚠️ Queued, scheduled and retried, now including a price alert to every investor; email wired, SMS by webhook only; nothing verified live; no opt-out |
| Reports and analytics | ⚠️ Nine reports with CSV (inventory, revenue, trade volume, KYC audit trail, transaction log, stock movements, farmer settlements, notification dispatch, bulk offers) plus an executive summary; no generated PDF, no management dashboard, no investor P&L or reconciliation reports |
| Auditor read-only views | ✅ `/auditor` shows the same reports read-only; CSV only |
| Farmer login | ⚠️ A `/farmer` page shows deliveries, what is owed and payments; farmers still need an account linked by staff |
| Farmer settlement | ⚠️ Request, different-admin approval and recorded payout, with an SMS to the farmer; the money is sent by hand |
| Mobile Money deposits and payouts | ⚠️ Deposit intents, matching and an exception queue in the database; no aggregator, callback function or screens; payouts by hand |
| Marketing agent (refer and earn) | ⚠️ Code, attribution, agent screen and admin screen; earnings are a calculated figure with a default bonus of 0, nothing is paid |
| Bulk buyer (bulk offers) | ⚠️ Offer, admin decision and status; no negotiated price, margin check, reservation or settlement |
| Public website | ✅ Landing page with a live price board and admin-editable content (not in the proposal tables, built anyway) |
| 2FA and "end-to-end encryption" | ⚠️ Email OTP, RLS and private buckets; no TOTP |
| Real-time sync across modules | ⚠️ Single-transaction RPCs keep data consistent; the UI is reload-based |

**Reading:** everything money- and stock-critical in the proposal is built, and so is most of the growth layer the earlier analysis called missing: buy-back, the marketplace, hub transfers, referrals, bulk offers and the auditor portal. What is left falls in three groups. First, work outside the repository: an SMS aggregator, a Mobile Money aggregator, staging, UAT and a security review. Second, the screens and schedules that finish what is already in the database: scheduled expiry, the deposit screens, a settings screen. Third, business decisions that the code has got ahead of: referral payment, how bulk offers turn into a sale, and how often investors want price alerts.

**Tests (verified passing at `39caa2a`, run for this analysis):**
- SQL: 34 files, 815 checks, applied to a fresh database of all 50 migrations (`python supabase/tests/run.py`).
- Frontend: lint clean; Vitest 15 files, 132 tests; `npm run build` succeeds (544 kB, 168 kB gzip).
- SQL `01`–`04`: ledger, withdrawals, payout destinations, trading.
- `05`, `06`, `08`, `09`: notifications, price-window alerts, schedules, collection and trade messages.
- `07`, `11`, `14`: storage loss and cost basis, monthly statement, uncosted holdings.
- `10`: platform settings lockdown.
- `12`, `13`, `15`, `16`, `19`: farmer payee, prices, payout amounts, payouts, farmer notifications.
- `17`, `18`: account status and restrictions, admin reports.
- `20`, `21`: role maker-checker, last-admin guard.
- `22`, `23`: buy-back and marketplace.
- `24_data_api_grants`, `25`: explicit grants, including `service_role` function grants.
- `24_momo_deposits`: Mobile Money deposit intents and the exception queue.
- `26`, `27`: public price board and website content.
- `28`: price-change notifications.
- `29`: referrals, bulk offers and the auditor exports.
- `30`: summary, stock-movement and farmer-settlement reports.
- `31`, `32`, `33`: hub transfers, staff do not trade, and the three review gaps.

## 9. Summary verdict

A disciplined Phase 1 platform that has grown a second layer quickly. The ledger-first, integer-only, idempotent, RLS-enforced design is still followed closely in SQL and TypeScript, and the places where one person could do too much each need a second person or a guard: withdrawals, farmer payouts, role grants, transfer write-offs, bulk offers, the last admin and platform settings. The newest work (transfers, staff-do-not-trade, the review gaps) came with tests in the same change.

The highest-value next steps, in order:
1. **Schedule buy-back and listing expiry** (a pg_cron job each, in one small migration with a test), and correct the migration comment. This is the only item where code and an agreed rule disagree today.
2. **Choose and verify the delivery and payment providers:** an SMS aggregator behind the webhook, and a Mobile Money aggregator with a verified callback function, then build the investor deposit screen and the admin unmatched-deposit queue the database is waiting for.
3. **Decide how investors are told about prices:** keep one message per commodity, batch per window, or let investors choose. Decide whether prices stay a human action.
4. **Record the business decisions the code assumed:** referral bonus and when it is paid, and what an accepted bulk offer leads to.
5. **Decide the cost basis of pre-existing holdings** and the `cost_release_policy` to run at launch, and give admins a settings screen.
6. **Staging, UAT and a security review**, including RLS tested with each role.
7. **Route-level code splitting** to clear the bundle warning.
