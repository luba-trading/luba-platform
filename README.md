# Luba Commodity Trading Platform

Web platform for trading real agricultural commodities in Uganda. Investors fund a UGX wallet, buy and sell commodities by the kilogram, and either keep them in a regional hub or collect them. Farmers deliver stock to hubs, hub managers record stock movements, and admins publish prices twice a day.

The architecture rules and roles live in [CLAUDE.md](CLAUDE.md), and agreed business decisions and open questions live in [docs/BUSINESS_DECISIONS.md](docs/BUSINESS_DECISIONS.md). Read both before changing anything.

New to the code? Start with [docs/HANDOVER.md](docs/HANDOVER.md).

## Stack

React + TypeScript (Vite) on the front end, Supabase (Postgres, row-level security, Edge Functions, Storage) on the back end.

## Getting started (Windows / PowerShell)

```powershell
npm install
Copy-Item .env.example .env.local   # then fill in the project URL and publishable key
npm run dev
```

### Looking at the app without a database

```powershell
npm run demo         # the app on fixture data — no keys, no database, no Supabase project
npm run demo:check   # headless check that every demo screen renders real numbers
```

The first `demo:check` needs a browser: `npx playwright install chromium`.

The demo opens as an investor. Staff do not trade, so the hub and admin screens are a second
persona: add `?as=staff` to the address (for example `http://localhost:5173/hub?as=staff`) and
`?as=investor` to go back. The choice is kept for the browser tab.

`npm run demo` serves the same pages with `src/lib/supabase.ts` swapped for a
fixture-backed stub (`src/demo/`). The swap happens at resolve time in
`vite.demo.config.ts`, so `npm run build` — which uses the normal config — cannot
contain fixture data. Use it to review layout and wording, and to show someone a
screen, without touching a real project.

`npm run demo:check` drives those pages in headless Chromium and fails if a screen
renders empty. It exists because the first version of the stub filtered rows the
wrong way round: every page came up blank while the console stayed silent. If the
check starts failing, fix the stub or the fixtures — do not relax the assertions.

## Database

Every schema change is a migration in `supabase/migrations/`. Apply them with the pinned CLI:

```powershell
npx --yes supabase@2.114.0 migration list
npx --yes supabase@2.114.0 db push
```

| Migration | Contents |
| --- | --- |
| `20261210120000_foundation` | Roles, profiles, money / holdings / hub-stock ledgers, audit log, RLS |
| `20261210130000_core_functions` | Price publishing, farmer deliveries, MoMo and bank deposits, quotes and trades |
| `20261210140000_kyc` | KYC submissions and documents, private storage buckets, admin review |
| `20261210150000_quote_expiry_fix` | Expired trade quotes are now recorded as expired |
| `20261211090000_withdrawal_account_type` | Adds the `withdrawal_payable` account type (own migration so 0007 can use it) |
| `20261211090100_prices_and_withdrawals` | 09:00 / 21:00 price schedule with emergency overrides; withdrawal requests, approvals and payouts |
| `20261211120000_stock_lots` | Stock lots and one ownership ledger (Luba / farmer consignment / investor; available / reserved / quarantined / in transit); delivery intake with quality split; admin quarantine decisions; trades allocate lots oldest first |
| `20261211150000_hub_screens` | Receiving and quarantine decisions take a client request id (no double recording); read functions for the hub and quarantine screens |
| `20261211180000_collections` | Physical collection: reserve on request, admin approval, release at the hub against a 6-digit code (locks after 5 wrong codes); `holding_balances.available_grams` |
| `20261211200000_review_bank_deposit_self_guard` | An admin cannot review their own bank deposit |
| `20261211210000_farmers` | Farmers are rows in `farmers`, not auth profiles (nullable `user_id` for a future login); owner validated by trigger; unique phones; `register_farmer` / `update_farmer` |
| `20261211220000_kyc_phone` | KYC asks for the investor's phone when the profile has none; copied to the profile on approval |
| `20261211230000_withdrawal_payout_separation` | The admin who approved a withdrawal cannot also record its payout; a different admin must |
| `20261211240000_payout_destinations` | Investors save payout destinations (Mobile Money or bank); a new one waits a configurable cooldown (default 24 h, max 5 saved); `request_withdrawal` now takes a saved destination id, and the free-text version is dropped |
| `20261211240100_notifications` | Notifications outbox: KYC, deposit and withdrawal outcomes queue an SMS and an email in the same transaction; `claim_notifications` / `mark_notification_sent` / `mark_notification_failed` for the dispatcher, with retry backoff; `notification_outbox_problems` view |
| `20261211240200_price_window_check` | `check_price_publication()` alerts every admin once per slot when a price window closes with an active commodity unpriced |
| `20261211240300_storage_charge_types` | Adds the `storage_charge` money entry / account type (own migration, like `withdrawal_account_type`) |
| `20261211240400_storage_loss_cost_basis` | Cost basis for investor holdings (`lot_costs`, `lot_cost_movements`, `lot_cost_balances`), the daily storage loss job (`post_storage_loss`, `post_daily_storage_loss`), the monthly storage charge (`post_storage_charges`), exceptional-loss posting, and `get_investor_portfolio()` with realised / unrealised P&L |
| `20261211240500_schedules` | pg_cron jobs: price alerts (5 min), storage loss (daily), storage charges (monthly), and the notification dispatcher (1 min, once Vault secrets exist) |
| `20261211240600_collection_trade_notifications` | Collection code, approval, release and lockout by SMS/email; trade confirmations with a derived receipt reference (`receipt_ref`, `LB-YYMMDD-NNNNNN`); `get_my_receipts()` |
| `20261211240700_platform_settings_lockdown` | `platform_settings` becomes read-only to clients; `update_platform_settings(jsonb, note)` is the only write path (admin only, unknown keys refused, actor and reason audited) |
| `20261211240800_monthly_statement` | `get_statement_money` / `get_statement_stock` / `get_statement_summary` for a Kampala calendar month: money in and out, produce movements, and closing balance, holdings and cost **as at the end of that month** |
| `20261211240900_farmer_payee` | A consignment farmer gets a `farmer_payable` account on first delivery, with or without an app login (`money_accounts.farmer_id`); `get_farmer_payables()` for hub staff and admins; `get_my_farmer_deliveries()` for the farmer |
| `20261211241000_farmer_prices` | `farmer_prices` (append-only, effective-dated) and `set_farmer_price()` — the only way to record what a consignment lot is owed, which nothing previously could |
| `20261211241100_uncosted_holdings` | Stock held from before cost basis existed could not be sold, collected or written off, and one such holding aborted the daily storage-loss run for everyone. `platform_settings.cost_release_policy` (`strict` default / `provisional`), `set_opening_cost()`, `get_uncosted_holdings()`, `get_cost_basis_status()`, and `lot_costs.cost_source` so a placeholder is never mistaken for a real cost |
| `20261211241200_hub_payables_screen` | `list_hub_consignment_payables()` — per-lot consignment payables at one hub, with the latest agreed price and whether a lot still needs one |
| `20261211241300_integer_division` | Fixes a rounding bug: `sum()` returns `numeric`, so the round-half-up formula did real division and every farmer payout was UGX 1 over. Casts the aggregate rather than the result |
| `20261211241400_farmer_payout` | Paying a farmer: `farmer_payouts` with request → approve by a *different* admin → record the transfer, `request/approve/complete/cancel_farmer_payout()`, `list_farmer_payouts()`, and `buy_out_consignment()` — buying produce out of consignment is what creates the debt, so a payout can never exceed what the ledger says is owed |
| `20261211241500_farmer_self_visibility` | A farmer can read their **own** `farmers` row (previously only hub staff and admins could), which anything signed in as the farmer depends on |
| `20261211241600_account_status` | Account status (`active` / `restricted` / `suspended` / `closed`) and per-activity restrictions (buying, selling, withdrawals, collections) on `profiles`, changed only through `set_account_status` with a required reason and kept in the append-only `account_status_events`; suspended and closed accounts lose all roles; restrictions are enforced by triggers where quotes, withdrawal requests and collection requests are created (and again when a quote is executed); closing needs an empty account; `admin_list_users`, `admin_account_status_history` |
| `20261211241700_admin_reports` | Read-only reports for admins and auditors: `report_inventory()` (stock at every hub by owner and state), `report_revenue()` (income by day and cause), `report_trade_volume()`, `report_kyc_audit()` (every submission with its decision and reviewer); ranges are Kampala days, at most a year |
| `20261211241800_farmer_payout_notifications` | A farmer is told by SMS when money is sent to them or a payment is cancelled; the outbox can address a farmer who has no account (`farmer_id`), not only a profile; `get_my_farmer_payouts()` / `get_my_farmer_owed()` and the `/farmer` page |
| `20261211241900_role_maker_checker` | Granting a role needs two admins: `role_change_requests` plus `request_/approve_/reject_/cancel_role_change()`. Clients lose write access to `user_roles`, so an admin can no longer grant themselves `platform_admin` with a direct insert |
| `20261211242000_last_admin_guard` | One admin cannot lock everybody out: suspending or closing the last admin is refused, clients lose UPDATE on `profiles`, and a trigger guards `is_active` / `account_status` even for the owner |
| `20261211242100_buyback` | Buying produce back from investors: `buyback_requests` + `buyback_matches`, funded or conditional with a real deadline, capacity checked against `platform_trading` cash less what is already promised, expiry releases the reservation and leaves the produce with the investor |
| `20261211242200_marketplace` | Investor-to-investor selling: `marketplace_listings` + `listing_offers`, the seller sets the price and the buyer may offer less, both parties must hold the commodity at the same hub, money and ownership move together on acceptance, and a 1% fee falls on the buyer so the seller receives the price in full |
| `20261211242300_explicit_data_api_grants` | States the Data API privileges outright: `anon` gets nothing, `authenticated` gets SELECT (rows still gated by RLS) and writes only on commodities, hubs and hub_managers, `service_role` gets the standard four. Needed because Supabase no longer grants new tables to these roles by default |
| `20261211242400_service_role_function_grants` | `service_role` can run the four functions the Edge Functions call (`claim_notifications`, `mark_notification_sent` / `_failed`, `check_price_publication`); they were only callable through Supabase's old default function grant |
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
| `20261215170100_internal_function_grants` | Revokes `anon` and `authenticated` execute on three internal helpers, including `_allocate_commercial_sale` |
| `20261217120000_contact_enquiries` | Stores messages sent from the public Contact page for admins to answer |
| `20261217130000_enquiry_staff_alert` | Alerts staff to a new contact enquiry |
| `20261218090000_consignment_payables_all_hubs` | `list_hub_consignment_payables(_hub_id default null)`: no hub id means all hubs and is admin-only, which the Admin → Farmers screen needs; fixes "could not find the function … without parameters" |
| `20261218100000_quarantine_decisions` | `list_quarantine_decisions()` — one row per release or rejection of quarantined stock, with grams, reason and who decided; shown under Admin → Quarantine → Recent decisions |
| `20261218110000_rejected_stock_dispositions` | Outcomes for rejected stock (returned, held pending dispute, disposed, salvage): append-only `rejected_stock_dispositions`, `record_rejected_disposition()`, `list_rejected_stock()`, `list_rejected_dispositions()`; shown under Admin → Quarantine |
| `20261218140000_listing_status_with_pending_offers` | Withdrawing or declining one offer puts a listing back on the market only when no other offer on it is pending; listings left in the wrong state by the old behaviour are corrected |
| `20261218130000_marketplace_remainder_alerts_closure` | Accepting a partial offer returns the unsold remainder to the seller and releases produce stranded by the old behaviour; offers send messages (`listing_offers_notify`); a hub with rejected stock awaiting an outcome cannot be closed |
| `20261219090000_momo_late_payment_credit` | A Mobile Money payment that quotes our reference for exactly the amount asked is credited even if it arrives after the deposit's time; everything else still goes to the unmatched queue |
| `20261219100000_my_stock_loss_requests` | `list_my_stock_loss_requests()`: a person's own stock-loss requests with the decision and its reason, so a hub manager can see an outcome and cancel a pending request |
| `20261219110000_notification_opt_outs` | `notification_opt_outs` and `set_notification_opt_out()`: an investor can turn price alerts off by text or by email; enforced where the alert is queued, and the one optional message kind |
| `20261219120000_audit_trail_viewer` | Indexes on `audit_log` by person and record, `list_audited_tables()`, and an `audit_log` read policy that keeps enquiry history from auditors |
| `20261219130000_change_own_phone` | `update_my_phone()`: an active investor changes their own phone number; alerts the old number and the email, redirects waiting texts |
| `20261219140000_stock_loss_releases_cost` | Approving a stock loss of an investor's produce releases its cost basis with the grams, and refuses to write off produce with no recorded cost |
| `20261218120000_website_only_active_commodities` | `public_site_content()` lists only commodities that are both flagged for the website and active, so switched-off products no longer appear on the landing page |
| `20261221100000_marketplace_fee_payer` | Luba chooses whether the buyer or the seller pays the marketplace fee |
| `20261223120000_marketplace_buyback_reports` | Marketplace trade and buy-back reports for admins and auditors |
| `20261224090000_auditor_read_only` | Closes three ways an auditor could change data |
| `20261227120000_close_single_person_money_actions` | Money, advance and stock actions that skipped the second approval can no longer be called directly |
| `20261227130000_advance_recovery_approval` | Two-person recovery of consignment advances |
| `20261227140000_obligation_cancel_approval` | Cancelling a farmer obligation needs a second admin |
| `20261227150000_refunds_reversals` | Two-person fee refunds and marketplace trade reversals |
| `20261227160000_reversal_notifications` | Notifies the people affected by a refund or reversal |
| `20261227215616_adjustment_approval_and_sale_retry` | Settlement adjustments need a second admin; retried manual sales, farmer payout requests and bulk offers are recorded once |

Screens built against the cost-basis and receipts functions: **Portfolio** (held grams, cost paid, value at today's sell price, unrealised and realised P&L, storage charged, and an honest "cost not recorded" state for stock bought before cost basis existed) and **Receipts** (one line per money movement, searchable by reference). A trade's confirmation dialog shows the reference derived from the journal entry it posted. The **Hub** screen shows consignment produce still owed to each farmer, per lot, and lets a manager agree or change the price. **Admin → Farmers** is the payout queue: what is owed to each farmer, buying produce out of consignment, requests waiting for a second admin, payouts to record as sent, and what has already been paid. **My produce** (`/farmer`) is the farmer's own page — deliveries, what is owed, what is on its way, and every payment with the reference to quote; a farmer who is not staff sees this instead of the investor tabs. **Statement** turns a month into a printable document (money, produce, and where things stood at month end); `print.css` strips the navigation and on-screen controls so it prints as a one-page record. **Admin → Users** searches accounts and applies or lifts a status or restrictions (reason required, history shown); an investor whose account is limited sees a notice on every screen that says what is limited but not why. **Admin → Reports** has Inventory, Revenue, Stock movements, Farmer settlements, Executive summary, KYC audit trail, Transaction log, Notifications and Bulk offers, each with a CSV download that neutralises spreadsheet formulas.

Money is stored as whole UGX in `bigint`; weight is stored as grams in `bigint`. Ledger, lot, price-history and audit tables are append-only.

## Edge Functions

`supabase/functions/dispatch-notifications` sends queued notifications (service role only). Message text is in `_shared/templates.ts`. Email is wired (Resend by default, or your own webhook — configure with secrets, no code change); SMS goes through a generic webhook when `SMS_PROVIDER=webhook` and `SMS_WEBHOOK_URL` are set (an aggregator still has to be chosen and its adapter put behind that URL); with no provider configured `sendSms` throws and those rows stay queued and visible in `notification_outbox_problems`. Nothing has been verified against a live provider. Deploy with `npx --yes supabase@2.114.0 functions deploy dispatch-notifications`. **It is scheduled automatically** by migration `20261211240500_schedules` once the Vault secrets `luba_project_url` and `luba_service_role_key` exist; see [docs/RUNBOOK.md](docs/RUNBOOK.md).

`supabase/functions/check-price-windows` alerts admins when a 09:00 or 21:00 price window has closed with an active commodity still unpriced (migration `20261211240200_price_window_check`). The same `20261211240500_schedules` migration runs the underlying SQL every five minutes. Prices still have to be set by a person; nothing publishes them automatically.

`supabase/functions/provision-staff-account` creates a staff login after a second admin approves the invite. The account is created with a confirmed email and **no password**: nobody sets one for the staff member. They sign in with an emailed code and may then set their own (Password in the app bar, or Forgot password on the sign-in page). Deploy with `npx --yes supabase@2.114.0 functions deploy provision-staff-account`.

## Frontend tests

`npm test` runs the screen tests and the Edge Function tests with Supabase faked; `npm run lint` and `npm run build` complete the checks CI runs on the front end.

## Database tests

`supabase/tests/` holds SQL tests for the rules the money and stock ledgers depend on: balanced and append-only ledgers, idempotent deposits and withdrawals, approval and payout separation, saved payout destinations with their cooldown, trades that never create or lose money or stock, storage loss and cost basis, notifications and their scheduling, monthly statements, farmer payables, prices and payouts, account status and restrictions, admin reports, and the protections around roles (a grant needs a second admin; the last admin cannot be removed). They run against a throwaway local PostgreSQL, so no Supabase project or Docker is needed:

```powershell
pip install pgserver
python supabase/tests/run.py              # all tests
python supabase/tests/run.py withdrawals  # only files with this in the name
```

The runner applies every migration to a fresh database (using `local_supabase_stub.sql` for the `auth` and `storage` pieces Supabase provides), then runs each `NN_*.sql` file in a transaction that is rolled back. Run it after adding a migration, and add a test file when you add a money or stock rule. The stub is a stand-in, so a passing run does not replace trying a migration on a Supabase branch database before `db push`.
