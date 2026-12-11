# Luba Platform — Codebase Analysis

**Repo:** `github.com/luba-trading/luba-platform` · **Branch:** `main` @ `15b15f0` · **Analyzed:** 11 December 2026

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
| Backend | Supabase: Postgres, RLS, `SECURITY DEFINER` RPCs, Storage, Edge Functions (declared, not yet present in repo) |
| Build | `tsc -b` + `vite build` — both pass cleanly as of this commit |

## 3. Architecture principles (from `CLAUDE.md`, consistently upheld)

- **Ledger-first:** every money and stock change is an append-only ledger entry.
- **No client-side mutations of money/stock:** changes happen only through single-transaction `SECURITY DEFINER` functions.
- **Integer-only money:** UGX `bigint`, grams `bigint` — no floating point anywhere in the value path.
- **Idempotency:** mutating flows take `client_request_id` (UUID generated once per form mount) so double-taps/retries can't duplicate work.
- **Short-lived quotes:** trade prices lock for a countdown window; expired quotes are swept on the next quote request.
- **Full audit:** `audit_log` records who did what; ledger/trade/price-history/audit tables have append-only triggers blocking `UPDATE`/`DELETE`.

## 4. Database layer (14 migrations)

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

### Key flows (server-side)

- **Deposit (bank):** investor uploads proof to private `deposit-proofs` bucket → `submit_bank_deposit` (unique bank reference) → admin `review_bank_deposit` (self-review blocked) → double-entry credit.
- **Withdrawal:** investor saves a payout destination (KYC-approved, idempotent, normalised MoMo/bank details) → `request_withdrawal` holds amount + fee in `withdrawal_payable` against a *saved* destination after its cooldown → `pending → approved → paid | failed` or `pending → rejected | cancelled`; second admin required above UGX 1M; **the approving admin cannot record the payout** (two-admin minimum); rejection/failure returns money.
- **Trade:** `create_trade_quote` (sweeps expired quotes, locks price) → `execute_trade_quote` in one transaction: money ledger + lot allocation oldest-first.
- **Collection:** `request_collection` reserves lots oldest-first, returns 6-digit code → admin approves → hub manager `release_collection` verifies code (5 failures → lock) → stock leaves hub.
- **Quarantine:** receiver cannot decide their own lot; admin `resolve_quarantine` releases (to available/farmer consignment) or rejects (leaves records), partial quantities allowed, note required.

## 5. Frontend structure

```
src/
├── app/App.tsx            Routes: sign-in, investor (home/market/wallet/kyc), admin (6 tabs), hub
├── auth/                  AuthProvider (profile + roles), RequireAuth, RequireRole, 15-min idle sign-out
├── lib/                   supabase client, types, format (UGX/kg helpers), useWallet, useMarketData,
│                          useCollections, depositInstructions (env-configured bank account)
├── theme.ts               MUI theme (Playfair display, brand colors)
└── pages/
    ├── SignIn.tsx         Email OTP only (6-digit code), auto-create user
    ├── Dashboard.tsx      Holdings per hub, collections, quick actions
    ├── Market.tsx         Prices, buy/sell via TradeDialog (quote countdown), collect via CollectDialog
    ├── Wallet.tsx         Balance, deposit/withdraw dialogs, transactions (ledger lines), request lists
    ├── Kyc.tsx            Individual/corporate form, NIN/passport, mirrors submit_kyc validation client-side
    ├── DepositDialog.tsx  Bank transfer + proof upload (10 MB, 4 types, immutable unique paths)
    ├── WithdrawDialog.tsx Pick a saved payout destination (cooldown-shown), per-form `client_request_id`, client-side limits
    ├── AddDestinationDialog.tsx Save a MoMo number or bank account once (KYC-gated, cooldown starts on save)
    ├── TradeDialog.tsx    Quote → countdown → confirm; expired → re-quote
    ├── CollectDialog.tsx  Quantity, collector identity, preferred date; per-form request id
    ├── admin/             Deposits, Withdrawals (2-approval UX), Kyc, Prices (window/emergency UX),
    │                      Quarantine, Collections (approve/lock/unlock/cancel), ProofDialog (signed URLs, 120 s)
    └── hub/               Hub (stock summary, deliveries, collections queue), ReceiveDialog,
                           ReleaseDialog (code entry), RegisterFarmerDialog
```

## 6. Security posture

**Strengths**
- RLS on every table; roles derived from `user_roles` server-side only.
- Money/stock mutations exclusively via `SECURITY DEFINER` functions in single transactions.
- Append-only triggers on ledger/trade/price-history/audit tables.
- Private storage buckets; files accessed only through short-lived (120 s) signed URLs.
- Unique bank references and NIN/passport constraints prevent replay/duplication.
- Self-review guard on bank deposits; receiver-can't-quarantine-own-lot guard.
- Idempotency keys on all state-changing hub/investor flows.
- Idle sign-out (15 min) and screen-level role guards (`RequireRole`).

**Gaps / risks**
1. **Tests exist but aren't wired into CI.** `supabase/tests/` now covers ledger rules, withdrawals, payout destinations and trading (109 checks, verified passing locally against all 14 migrations). The runner needs `pip install pgserver`; nothing yet runs it — or `tsc`/`vite build` — automatically on push.
2. **No Edge Functions in repo** despite README/CLAUDE declaring them (MoMo callbacks, price cron). Price publishing currently relies on an admin visiting the page inside the window; the 09:00/21:00 schedule has no server-side scheduler committed.
3. **No CI.** Nothing runs `tsc`/`vite build` or the SQL tests on push (both pass today, but that can drift silently).
4. **Anon key in `.env.example`** points at a real Supabase project URL — fine for a publishable anon key, but worth confirming RLS is airtight since that key is public by design.
5. **No rate limiting visible** on OTP sign-in or quote creation from the client (Supabase defaults apply).
6. **Single-bundle build (526 kB / 163 kB gzip)** — code-splitting warning from Vite; admin/hub routes could be lazy-loaded.
7. **`audit_log` coverage** depends on each function remembering to write entries; there's no trigger-based fallback on business tables.
8. **Farmer login** is designed for (`farmers.user_id` nullable) but not implemented; farmers currently have no self-service surface.

## 7. Code quality assessment

- **Consistency: high.** Every dialog that mutates state is mounted only while open with a fresh `crypto.randomUUID()` request id; every admin queue follows load → pending → recent pattern with `onStale` refresh on already-decided errors.
- **Type safety: high.** Strict TS, shared `types.ts`, `as unknown as` casts only at the Supabase RPC/Postgrest boundary.
- **Validation: dual-layer.** Client mirrors (NIN regex, phone normalisation, kg parsing, adult-date check) explicitly documented as convenience only — "the database stays the authority."
- **UX care:** stale-queue handling, immutable-upload comments, name-mismatch warning chips, emergency-price warnings, explanatory copy on irreversible actions.
- **Minor nits:**
  - `Deposits.tsx`/`Kyc.tsx` (admin) duplicate a load-`useEffect` + `reload` callback that could be one shared hook (pattern repeated across admin pages).
  - `Prices.tsx` toggles `commodities.is_active` via a direct `update()` from the client — the one place money-adjacent config bypasses an RPC (RLS presumably restricts it to admins, but it breaks the "mutations go through functions" convention).
  - Wallet `canWithdraw` compares `balance > fee` rather than `≥ min + fee` — server enforces the real limit, so this is only a button-enablement quirk.

## 8. Proposal promises vs. current implementation

Mapping the technical proposal's feature list onto the codebase as of `15b15f0`:

| Proposal promise | Status in codebase |
|---|---|
| Easy registration + KYC | ✅ Email OTP sign-in, NIN/passport KYC, corporate path |
| Digital wallet (deposits/withdrawals) | ✅ Bank-proof deposits, MoMo/bank withdrawals with dual approval |
| Live trading (buy & sell in real time) | ✅ Quote-locked trades over published prices |
| Real-time portfolio monitoring | ✅ Dashboard holdings, wallet, per-hub balances (refresh-on-load, not push) |
| Storage in verified regional hubs | ✅ `stock_lots`, hub screens, quarantine, collections with codes |
| Withdraw funds / collect stock | ✅ Both flows complete end-to-end |
| User & KYC management module | ✅ |
| Wallet & payments module | ✅ |
| Trading engine module | ✅ |
| Hub & inventory module | ✅ |
| Notifications (Email & SMS alerts) | ❌ Not started — no notification tables, templates, or Edge Functions in repo |
| Reports & analytics (smart reports) | ⚠️ Partial — admin queues and history dialogs exist; no dedicated reporting/analytics module |
| Marketing agent (refer & earn) | ❌ Role exists in schema; no UI or commission logic |
| Bulk buyer (bulk offers) | ❌ Role exists in schema; no UI or offer flow |
| Farmer login (view prices/lots, receive payments) | ❌ Farmers are hub-entered records with no auth surface yet (`farmers.user_id` is ready for it) |
| Auditor read-only views | ⚠️ Role exists; audit trail exists, but no dedicated auditor screens |
| Email & SMS alerts on events | ❌ Same as notifications |
| 2FA / "end-to-end encryption, secure data storage" | ⚠️ Email OTP + RLS + private buckets cover the spirit; no TOTP 2FA or E2E encryption |
| Real-time sync across modules | ⚠️ Single-transaction RPCs guarantee consistency; UI is reload-based, not live-synced |

**Reading:** everything money- and stock-critical in the proposal is built and built carefully. The un-built items are the *growth and assurance* layer — notifications, reporting, farmer self-service, marketing/bulk-buyer roles — which is a sensible Phase 2 list and matches `docs/BUSINESS_DECISIONS.md` still being actively edited.

**Tests added at `15b15f0` (verified passing):** 4 SQL test files, 109 checks total —
- `01_ledger.sql` (14): idempotent MoMo callbacks, balanced entries, append-only enforcement, no client writes to money tables, per-investor ledger privacy.
- `02_withdrawals.sql` (35): hold on request, idempotent retries, limits, approval flow, two-admin rule, approver≠payer separation, payout ledger movement, own-request guards.
- `03_payout_destinations.sql` (36): KYC gate, cooldown enforcement, normalisation (256-format MoMo), idempotent saves, duplicates, soft-remove privacy, withdrawal only to saved destinations.
- `04_trading.sql` (24): quote price locking vs later price changes, idempotent execution, expired-quote refusal, KYC/funding gates, stock conservation (nothing created or lost).

All 4 files pass locally against all 14 migrations (run against a local PostgreSQL 17; `pgserver` itself was unavailable in this environment, so the suite was executed with the same sequence `run.py` performs).

## 9. Summary verdict

A well-built, convention-disciplined Phase 1 MVP. The ledger-first, integer-only, idempotent, RLS-enforced design from `CLAUDE.md` is followed unusually faithfully in both SQL and TypeScript, and the recent migrations (stock lots, collections, farmers, KYC phone, payout destinations) show active, careful iteration with legacy-data migration handled explicitly.

The withdrawal path has notably hardened across the last three commits: free-text payout details are gone in favour of cooldown-gated saved destinations, and no single admin can both approve and settle a payout.

The highest-value next steps, in order:
1. **CI** running `tsc -b && vite build` and `python supabase/tests/run.py` on every push — the pieces all exist now, they just aren't automated.
2. **Server-side price scheduler** (cron/Edge Function) so the 09:00/21:00 windows don't depend on an admin being online.
3. **Notifications module** (proposal promise, nothing built yet) once the money paths settle.
4. **Route-level code splitting** to clear the bundle warning.
5. Decide whether `commodities.is_active` should move behind an RPC for convention consistency.
