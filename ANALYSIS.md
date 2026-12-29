# Luba Platform — Codebase Analysis

**Repo:** `github.com/luba-trading/luba-platform` · **Refreshed:** 18 December 2026, against `main` through migration `20261218140000`; later work on branch `feature/momo-deposit-screens` adds `20261219090000` and `20261219100000`

> **Update, 29 December 2026.** Counts, the migration table, gaps 10, 12 and 15 and the test results were rechecked against `88c20b5`. The rest describes the code as of 18 December; for later features see [docs/CHANGELOG.md](docs/CHANGELOG.md). There are 103 migrations, 66 SQL test files (1,374 checks) and 70 Vitest files (856 tests, plus 11 `it.fails`).

> **Open items from the 27 December 2026 review.** Notification dispatch is not scheduled (two Vault secrets missing; 75 messages queued, clear stale ones first). Still one admin only: buy-back price quotes, consignment buy-outs, manual sales, assigning unmatched deposits and platform settings. No daily backups on the Free plan. No second-factor sign-in, leaked-password protection off, no security headers in `vercel.json`. Public repository. Fixed since: two-person settlement adjustments and safe retries.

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
| Backend | Supabase: Postgres, RLS, `SECURITY DEFINER` RPCs, Storage, pg_cron, Edge Functions (`dispatch-notifications`, `check-price-windows`, `provision-staff-account`) |
| Build and CI | `tsc -b` + `vite build`; CI runs lint, Vitest (70 files, 856 tests, plus 11 `it.fails` tests that pin known screen gaps, such as dialogs that make a new request id on every retry; some are described in `docs/HANDOVER.md`, all are marked in the test files) and the SQL suite (66 files, 1,374 checks). A scheduled `keep-alive` workflow pings the Free-plan Supabase project twice a day. A manual `Deploy` workflow applies migrations after a typed confirmation; it does not deploy Edge Functions |

## 3. Architecture principles (from `CLAUDE.md`, consistently upheld)

- **Ledger-first:** every money and stock change is an append-only ledger entry.
- **No client-side mutations of money/stock:** changes happen only through single-transaction `SECURITY DEFINER` functions.
- **Integer-only money:** UGX `bigint`, grams `bigint` — no floating point anywhere in the value path.
- **Idempotency:** mutating flows take `client_request_id` (UUID generated once per form mount) so double-taps/retries can't duplicate work.
- **Short-lived quotes:** trade prices lock for a countdown window; expired quotes are swept on the next quote request.
- **Full audit:** `audit_log` records who did what, and admins and auditors can read it (Audit trail screen, 19 December 2026; auditors do not see the history of enquiries); ledger/trade/price-history/audit tables have append-only triggers blocking `UPDATE`/`DELETE`.

## 4. Database layer (103 migrations)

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
| `20261219090000_momo_late_payment_credit` | A payment that quotes our reference for exactly the amount asked is credited even if it arrives after the deposit's time; everything else still goes to the exception queue |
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
| `20261213123917_staff_invites` | Staff accounts are invited by one admin and approved by another; no self sign-up for staff |
| `20261213140000_fix_list_staff_invites` | Fixes an ambiguous column in `list_staff_invites()` |
| `20261213170000_farmer_procurement_settlement` | Outright credit, consignment advances, obligation payments and advance recovery |
| `20261213173000_farmer_obligation_cancel_and_self` | Cancelling an obligation (reversing its ledger entry); a farmer can read their own |
| `20261213180000_farmer_disbursement_approval` | Advances and obligation payments need a second admin |
| `20261213183000_farmer_settlement_statement` | Farmer settlement statement with timeline lines |
| `20261213190000_stocktake_reconciliation` | Stocktake sessions per hub: count, submit, approve, cancel |
| `20261213193000_quality_management` | Lot quality inspections and recorded stock loss |
| `20261213195000_commercial_marketplace` | Negotiated bulk-offer terms, fulfilment and commercial sale records |
| `20261213200000_pricing_engine` | Pricing rules and `quote_commodity_price()`; investor trades still use published prices |
| `20261213210000_stocktake_disposition_workflow` | Stocktake variances need a disposition reason |
| `20261213220000_bulk_offer_thread` | Bulk offer negotiation messages and counters |
| `20261213230000_commercial_sale_stock_linkage` | Commercial sales of Luba stock remove it from hub inventory, oldest first |
| `20261213240000_outright_credit_maker_checker` | Outright credit needs a second admin |
| `20261213250000_purchase_agreement_terms` | Purchase agreement terms captured on delivery lots |
| `20261213260000_farmer_settlement_adjustments` | Commissions, charges, deductions and credits on a farmer account |
| `20261213270000_farmer_settlement_breakdown` | Adjustment breakdown on the settlement statement |
| `20261213280000_buyout_commission_rule` | Commission or charge applied in the same transaction as a consignment buy-out |
| `20261213290000_drop_old_receive_delivery_overload` | Removes the superseded `receive_delivery` signature |
| `20261215090000_list_requester_ids` | Payout and outright-credit lists return the requester id so the screen can disable self-approval |
| `20261215120000_fulfil_requires_acceptance` | A bulk offer can be fulfilled only once accepted; the decision constraint now lets a fulfilled offer keep its decider |
| `20261215130000_bulk_offer_buyer_agreement` | Negotiated bulk-offer terms need the buyer's agreement (`buyer_agreed`) before an admin can accept; a counter withdraws it; a buyer may cancel until acceptance |
| `20261215130100_stock_loss_approval` | Stock losses are requested, then approved by a different admin; direct `record_stock_loss()` is closed to signed-in users |
| `20261215130200_stocktake_new_stock_check` | Stocktake approval is refused if stock arrived after the snapshot |
| `20261215130300_expiry_schedules` | Schedules buy-back and listing expiry every 5 minutes |
| `20261215140000_agreement_term_options` | Admin-managed agreement terms and payment-driven delivery settlement |
| `20261215150000_require_delivery_payment_terms` | Requires payment terms for new deliveries; historical lots and idempotent retries are unchanged |
| `20261215160000_hub_deactivation_controls` | Two-admin hub deactivation, live outstanding-work checks and protections against concurrent new work |
| `20261215170000_notification_retry_monitoring` | Enforces retry limits on stale claims and adds an admin problems list |
| `20261215170100_internal_function_grants` | Revokes `anon` and `authenticated` execute on three internal helpers that had been missed, including `_allocate_commercial_sale`, which wrote to the stock ledger with no caller check |
| `20261217120000_contact_enquiries` | Backend for the public Contact page. `contact_enquiries` and `enquiry_replies` have no client access and can never be deleted; `submit_contact_enquiry()` (the one thing `anon` can call) has a hidden-field trap and hourly limits per source address, per email or phone, and in total; admins list, answer and close enquiries. An email answer is queued in the same transaction; a phone or WhatsApp answer is recorded. `notification_outbox` can address an enquirer with no login |
| `20261217130000_enquiry_staff_alert` | Every active platform admin with an email address is emailed when an enquiry arrives (first 20 an hour), in the same transaction |
| `20261218090000_consignment_payables_all_hubs` | `list_hub_consignment_payables()` takes an optional hub; no hub means all hubs and is admin-only. Fixes the Farmers screen error |
| `20261218100000_quarantine_decisions` | `list_quarantine_decisions()` reads release and reject decisions back from the stock ledger |
| `20261218110000_rejected_stock_dispositions` | Append-only outcomes for rejected stock (returned, held pending dispute, disposed, salvage sold); one admin; no money posted |
| `20261218120000_website_only_active_commodities` | `public_site_content()` lists only commodities that are flagged and active |
| `20261218130000_marketplace_remainder_alerts_closure` | A partial sale returns the unsold remainder to the seller (and releases produce stranded earlier); messages for offers; hub closure counts rejected stock without a final outcome |
| `20261218140000_listing_status_with_pending_offers` | Withdrawing or declining an offer puts a listing back on the market only when no other offer on it is pending; listings left in the wrong state are corrected |
| `20261219100000_my_stock_loss_requests` | `list_my_stock_loss_requests()`: a person's own stock-loss requests with the decision and its reason, so a hub manager can see an outcome and cancel a pending request |
| `20261219110000_notification_opt_outs` | `notification_opt_outs` and `set_notification_opt_out()`: an investor can turn price alerts off by text or by email; enforced where the alert is queued, and the one optional message kind |
| `20261219120000_audit_trail_viewer` | Indexes on `audit_log` by person and record, `list_audited_tables()`, and an `audit_log` read policy that keeps enquiry history from auditors |
| `20261219130000_change_own_phone` | `update_my_phone()`: an active investor changes their own phone number; alerts the old number and the email, redirects waiting texts |
| `20261219140000_stock_loss_releases_cost` | Approving a stock loss of an investor's produce releases its cost basis with the grams, and refuses to write off produce with no recorded cost |
| `20261221100000_marketplace_fee_payer` | Luba chooses whether the buyer or the seller pays the marketplace fee |
| `20261223120000_marketplace_buyback_reports` | Marketplace trade and buy-back reports for admins and auditors |
| `20261224090000_auditor_read_only` | Closes three ways an auditor could change data |
| `20261227120000_close_single_person_money_actions` | Money, advance and stock actions that skipped the second approval can no longer be called directly |
| `20261227130000_advance_recovery_approval` | Two-person recovery of consignment advances |
| `20261227140000_obligation_cancel_approval` | Cancelling a farmer obligation needs a second admin |
| `20261227150000_refunds_reversals` | Two-person fee refunds and marketplace trade reversals |
| `20261227160000_reversal_notifications` | Notifies the people affected by a refund or reversal |
| `20261227215616_adjustment_approval_and_sale_retry` | Settlement adjustments need a second admin; retried manual sales, farmer payout requests and bulk offers are recorded once |

### Key flows (server-side)

- **Deposit (bank):** investor uploads proof to private `deposit-proofs` bucket → `submit_bank_deposit` (unique bank reference) → admin `review_bank_deposit` (self-review blocked) → double-entry credit.
- **Withdrawal:** investor saves a payout destination (KYC-approved, idempotent, normalised MoMo/bank details) → `request_withdrawal` holds amount + fee in `withdrawal_payable` against a *saved* destination after its cooldown → `pending → approved → paid | failed` or `pending → rejected | cancelled`; second admin required above UGX 1M; **the approving admin cannot record the payout** (two-admin minimum); rejection/failure returns money.
- **Trade:** `create_trade_quote` (sweeps expired quotes, locks price) → `execute_trade_quote` in one transaction: money ledger + lot allocation oldest-first.
- **Collection:** `request_collection` reserves lots oldest-first, returns 6-digit code → admin approves → hub manager `release_collection` verifies code (5 failures → lock) → stock leaves hub.
- **Quarantine:** receiver cannot decide their own lot; admin `resolve_quarantine` releases (to available/farmer consignment) or rejects (leaves records), partial quantities allowed, note required. Decisions are listed back on the Quarantine and hub screens. An admin then records an outcome for each rejected quantity (`record_rejected_disposition`); a hub cannot be closed while rejected stock has no final outcome.
- **Notifications:** an event queues an outbox row in the same transaction as the change (so a retry cannot send twice); `dispatch-notifications` claims due rows every minute and sends email (Resend or webhook) and SMS (webhook); failures back off and end up in `notification_outbox_problems`.
- **Account status:** `set_account_status` (admin, reason required, never your own account) writes the history row and the profile together; restrictions are checked where a quote, withdrawal request or collection request is created, and again when a quote is executed. Suspended and closed accounts lose all roles.
- **Roles:** an admin requests a grant or revocation with a reason; a different admin approves it. The last admin cannot be suspended, closed or deactivated.
- **Farmer payout:** request, approval by a different admin, then recording the transfer once the money has been sent by hand; the farmer is told by SMS.
- **Storage loss and charges:** `post_daily_storage_loss` and `post_storage_charges` run on pg_cron; cost leaves the holding with the grams, so realised and unrealised P&L stay separate from cash.
- **Buy-back:** `request_buyback` reserves the produce, an admin quotes (`quote_buyback`), the investor accepts. A funded offer settles in one transaction; a conditional one waits for its deadline. See gap 1: expiry is not yet scheduled.
- **Staff accounts:** an admin invites, a different admin approves, and `provision-staff-account` creates the login with no password; the staff member signs in with an emailed code and may set their own password (19 December 2026). Before then the approving admin chose the initial password, so accounts created earlier should be treated as having a password that admin knows.
- **Farmer credit and advances:** requested by one admin, approved by another, then posted to the farmer's ledger account.
- **Stocktake:** count, submit, then approval records each variance with its reason.
- **Marketplace:** `create_listing` reserves the grams; a buyer at the same hub offers at or below the asking price; `accept_listing_offer` re-checks the buyer's wallet and the reservation, then moves money, fee, stock and cost basis in one transaction, supersedes competing offers and returns the unsold remainder of a partly sold listing to the seller. A buyer can withdraw and a seller can decline; a listing goes back on the market only when no other offer on it is pending (`_relist_if_no_pending_offer`). Offers, acceptances, refusals and sales queue messages in the same transaction.
- **Mobile Money deposit (database side):** `initiate_momo_deposit` gives the investor a reference; `reconcile_momo_deposit` credits a matching callback once; anything that does not match is queued and an admin credits it or parks it in suspense with `resolve_unmatched_deposit`. Nothing calls `reconcile_momo_deposit` yet.
- **Hub transfer:** request, approve, dispatch (grams move to `in_transit`), receive at the destination (new lot with `parent_lot_id`), partial receipt allowed. A shortfall is closed by the two-admin write-off.
- **Price publication:** inserting a `commodity_prices` row fires `_notify_price_published`, which queues an SMS and an email for every active investor in the same transaction.
- **Referrals and bulk offers:** an agent's code is stored at `/register?ref=CODE` and claimed after sign-up; a bulk buyer's offer is reviewed by an admin other than the buyer. Both are records only.
- **Contact enquiries:** a visitor submits the form on `/contact` through `submit_contact_enquiry()`; active admins are emailed; an admin answers by email (queued) or records a phone or WhatsApp answer, then closes it. Nothing can be sent by SMS.
- **Staff do not trade:** `_assert_can_trade`, `_assert_not_staff` and the `guard_staff_roles` trigger stop staff trading and stop traders being made staff while anything is left in their account.

## 5. Frontend structure

```
src/
├── app/            App.tsx (routes; admin, hub and auditor screens load on demand), Shell, LazyPage
├── auth/           AuthProvider, route guards, idle sign-out
├── components/     Shared pieces, including usePrompt (dialogs in place of browser prompts) and SiteChrome (header and footer shared by the landing and contact pages)
├── lib/            Supabase client, types, formatting, hooks
├── demo/           Fixture client for npm run demo
└── pages/          Public, investor, farmer and bulk buyer screens
    ├── auditor/    Read-only portal
    ├── admin/      Includes PricingRules, CommercialSales and Overview
    │   ├── farmer-payouts/   One file per dialog, plus shared types
    │   └── reports/          One file per report (nine tabs), with CSV
    └── hub/        Hub, HubOverview, StocktakePanel, quality-loss and other dialogs
        └── parts/  Transfers list and request dialogs
```

Staff see only the screens for their work, and `NotForStaff` sends them away from trading routes.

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
- The only data `anon` can read is `public_price_board()` and `public_site_content()`, and the only thing it can write is a contact enquiry through `submit_contact_enquiry()`, which has no table access behind it and is rate-limited in the function.
- Internal helpers (underscore-prefixed `SECURITY DEFINER` functions) are not executable by `anon` or `authenticated`, and `41_internal_function_grants` fails if a new one is added without its revoke.
- Idempotency keys on state-changing flows; idle sign-out and screen-level role guards.
- CSV exports neutralise values that would run as spreadsheet formulas.

**Gaps and risks**
1. **Buy-back and listing expiry** was never scheduled (closed 15 December 2026, `20261215130300`). The first run settles any backlog of matches and listings already past their deadline. The comment in `20261211242100_buyback.sql` saying it was scheduled was wrong when written.
2. **Bulk offers can no longer be fulfilled before acceptance, or accepted without the buyer's agreement to negotiated terms** (closed 15 December 2026). Fulfilling an accepted offer also used to fail on a constraint, so the only offers that could be fulfilled were unaccepted ones. Both are fixed in `20261215120000`. Negotiating an offer that is already accepted still fails on the same constraint.
3. **No live delivery verified.** No SMS aggregator is chosen. Investors get one SMS and one email per commodity publication; they can switch each off themselves (19 December 2026).
4. **Mobile Money is half built.** The database side and the screens exist; there is no aggregator or callback function, so the investor option is off.
5. **Prices are published by a person.** Pricing rules produce suggested quotes and are not applied to investor trades.
6. **Cost basis for older holdings is undecided.** The screen to record it exists (19 December 2026: Admin → Platform → Settings → Produce with no recorded cost); what the holdings actually cost, and which policy to run at launch, is still the business's decision.
7. **Staging, UAT and security review are not evidenced.**
8. **`.env.example` contains the real project URL**, so RLS is the only barrier.
9. **No explicit rate limiting** for sign-in, quotes or referral claims. Contact enquiries are limited inside their function; the per-source limit trusts `x-forwarded-for`, which a caller can forge, and the hourly total can be used up to turn real visitors away.
10. **The first download is now 1,005 kB (290 kB gzip)** after splitting out staff screens. Investor screens and MUI are in the entry chunk; most users are on phones.
11. ~~Settings have no screen~~ Fixed 19 December 2026: Admin → Platform → Settings edits fees, limits, the on/off switches and the storage and cost settings, with a review step and a required reason. The referral bonus stays on its own screen.
12. **Functions with no screen:** `run_listing_expiry` and `run_momo_deposit_expiry`. The older single-person advance, obligation and exceptional-loss functions were replaced by two-person flows on 27 December 2026.
13. **Referral earnings are a calculation only.**
14. ~~A notification stuck in `sending` is re-claimed every 10 minutes without checking the attempt limit.~~ Closed 15 December 2026 (`20261215170000`, test `40`); a stale claim now counts against the limit and its delivery outcome is treated as unknown.
15. **Frontend coverage is partial.** `docs/HANDOVER.md` lists the 31 screen files with no direct test, including `admin/Quarantine.tsx`, which gained most of its logic on 18 December.
16. **Edge Function bearer check is not constant-time.** `check-price-windows` and `dispatch-notifications` compare the service-role key with `!==`. Low risk, easy to harden. `provision-staff-account` allows any origin in CORS, which is acceptable because it requires an admin's token.
17. **Free-plan pausing.** Supabase pauses a Free project with too little activity over a week. `.github/workflows/keep-alive.yml` calls `public_price_board()` twice a day (runbook, section 3a). That lowers the risk but is not a guarantee; the Pro plan is never paused and adds daily backups.
18. **No local Supabase stack.** There is no `supabase/config.toml`, so Edge Functions are tested with fakes and the SQL with pgserver, never together against a real Supabase.
19. **The marketplace has never been traded live.** No two-account trade has run on a real Luba database; the SQL and screen tests are the only evidence it works end to end. `docs/LIVE_TRADE_CHECKLIST.md` is the script for running one.
20. **Rejected-stock questions are open.** Salvage proceeds, who bears the loss on rejected outright-purchase stock, and quantities rejected at the delivery desk are not covered (`docs/BUSINESS_DECISIONS.md` section 3.1).
21. **Staff alerts and enquiry replies are email only.** A phone or WhatsApp answer to an enquiry is recorded, not sent.

*Closed since the previous analysis:* a partial marketplace sale stranding the seller's unsold produce; a listing with a second offer waiting going back on the market after a withdrawal or decline; "Take it down" hiding database errors; a buyer having no way to withdraw an offer on screen; Receipts search matching every row; trades with no name on Receipts, Statement and Wallet; rejected quarantine stock leaving no trace; the Farmers screen failing on consignment payables; the landing page showing switched-off commodities; buy-back and listing expiry now scheduled; stock losses need a second admin; negotiated bulk-offer terms need the buyer's agreement; stocktake approval refuses stock that arrived after the snapshot; route-level code splitting; a CI build that omitted most of the app; browser prompts that acted even when dismissed (the last two, on the transfer write-off screen, are now dialogs, 16 December 2026); `_allocate_commercial_sale` and two assert helpers being executable by `anon` or `authenticated` (`20261215170100`, test `41`); duplicate notifications when recording a send failed; a silent staff-activation failure; hidden provisioning errors; Approve offered to the requester on payouts, disbursements and outright credit.

## 7. Code quality assessment

- **Consistency: high.** Dialogs that change state mount only while open with a fresh request id, and admin queues follow the same load, act, refresh pattern with a stale-data path.
- **Type safety: high.** Strict TypeScript and shared `types.ts`; casts only at the Supabase boundary.
- **Validation: dual-layer.** The client mirrors database rules as a convenience; the database is the authority.
- **Tests: broad.** The SQL suite covers permissions, idempotency, failure paths and conservation of money and stock, and each new rule has a test file. Vitest covers routing, role guards, forms and helpers.
- **Minor nits (rechecked 18 December 2026):**
  - `Prices.tsx`, `Catalog.tsx` and `Website.tsx` write `commodities` and `hubs` directly from the client rather than through an RPC. Admin-only RLS (`is_admin()`) protects them and neither table is a ledger, but they bypass the audit-by-function pattern used elsewhere.
  - Wallet's `canWithdraw` compares the balance with the fee only; the server enforces the real limits, so this only affects button state.
  - `20261211242100_buyback.sql` described its expiry function as scheduled before it was (gap 1, now closed).
  - `Hub.tsx` is still about 600 lines.

## 8. Proposal promises vs. current implementation

| Proposal promise | Status |
|---|---|
| Easy registration and KYC | ✅ Email OTP sign-in, NIN/passport KYC, corporate path (phone OTP at sign-up is not built) |
| Digital wallet | ✅ Bank-proof deposits; MoMo and bank withdrawals with two-admin control |
| Live trading | ✅ Quote-locked buy and sell over published prices; staff cannot trade |
| Portfolio monitoring | ✅ Holdings, cost basis, realised and unrealised P&L, storage charges, receipts; refresh on load, not push |
| Storage in regional hubs | ✅ Lots, hub screens, quarantine with decisions shown and outcomes recorded for rejected stock, collections with codes, scheduled storage loss, transfers between hubs (Luba-owned stock) |
| Withdraw funds / collect stock | ✅ Both end to end (payouts are recorded by hand) |
| User and KYC management | ✅ KYC review, plus account status and restrictions with history |
| Selling back and investor-to-investor trading | ⚠️ Built and wallet-funded; expiry is scheduled; buyers can withdraw offers, sellers get unsold produce back after a partial sale, and offers send messages; not tried live (gap 19) |
| Notifications (email and SMS) | ⚠️ Queued, scheduled and retried, including a price alert to every investor, marketplace offer messages and an email to admins for each enquiry; email wired, SMS by webhook only; nothing verified live; investors can switch price alerts off |
| Reports and analytics | ⚠️ Nine report tabs with CSV plus an admin overview; no generated PDF, investor P&L or reconciliation reports |
| Auditor read-only views | ✅ `/auditor` shows the same reports read-only; CSV only |
| Farmer login | ⚠️ A `/farmer` page shows deliveries, what is owed and payments; farmers still need an account linked by staff |
| Farmer settlement | ⚠️ Payouts, advances, credit and adjustments with a second admin where money is requested; statements; money is sent by hand |
| Mobile Money deposits and payouts | ⚠️ Deposit intents, matching and an exception queue in the database; investor and admin screens built (off until the aggregator and callback exist); payouts by hand |
| Marketing agent (refer and earn) | ⚠️ Code, attribution, agent screen and admin screen; earnings are a calculated figure with a default bonus of 0, nothing is paid |
| Bulk buyer (bulk offers) | ⚠️ Offer, negotiation thread, decision and fulfilment with stock allocation; no money moves and no margin check (gap 2) |
| Public website | ✅ Landing page with a live price board (active commodities only) and admin-editable content, plus a Contact page with an enquiry form and admin answer flow (not in the proposal tables, built anyway) |
| 2FA and "end-to-end encryption" | ⚠️ Email OTP, RLS and private buckets; no TOTP |
| Real-time sync across modules | ⚠️ Single-transaction RPCs keep data consistent; the UI is reload-based |

**Reading:** the money and stock core of the proposal is built, along with most of the growth and procurement layers. What remains is provider integration and go-live evidence, a few missing schedules and screens, and business decisions the code has got ahead of.

**Tests (run 29 December 2026):** lint clean; `npm audit` 0 vulnerabilities; Vitest 70 files, 856 tests plus 11 expected failures, including Edge Functions; SQL 66 files, 1,374 checks against all 103 migrations; `npm run build` succeeds with placeholder variables (main chunk 1,005 kB, 290 kB gzip).

## 9. Summary verdict

The ledger-first, integer-only, RLS-enforced design still holds, and the handover work has made the front end easier to change. In order of value:
1. Choose and verify the SMS and Mobile Money providers, then build the callback function and switch the deposit screens on.
2. Staging, UAT and a security review with each role.
3. Record the open business decisions.
4. Run one real two-account marketplace trade on the live database, and keep its result.
