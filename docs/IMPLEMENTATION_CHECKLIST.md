# Luba Platform — Master Implementation Checklist

**Repository:** `luba-trading/luba-platform`  
**Branch reviewed:** `main`  
**Revised:** 29 December 2026 against `88c20b5`: lines contradicted by later work were corrected. This was not a line-by-line re-verification; external providers, UAT and production stay unverified.  
**Review baseline:** 13 December 2026  
**Sources:** `Luba Modern Market(1).docx` (April 2026 proposal), `docs/BUSINESS_DECISIONS.md`, repository source, Supabase migrations, SQL tests, README and CI workflow.

> Working tracker only. Statuses reflect evidence visible in the repository at the review baseline. A screen, schema object or stub alone does not prove an end-to-end workflow. External integrations, deployment, business decisions and UAT remain unverified until tested.

## Status legend

- [x] **Implemented — code evidence:** code/schema and/or automated tests exist; this does not prove production deployment or UAT.
- [~] **Partial:** some supporting implementation exists, but the full workflow is incomplete.
- [ ] **Not started / not evidenced:** no sufficient implementation evidence found.
- [D] **Deferred by agreement:** intentionally outside the initial release.
- [?] **Open decision / specification:** not yet agreed or fully specified.
- [V] **Needs verification:** requires live-environment, integration, security, operational or UAT evidence.

## 1. Executive summary

| Area | Assessment |
|---|---|
| Authentication and KYC | [~] Core flows exist; phone OTP and complete account controls remain incomplete |
| Wallet and withdrawals | [~] Ledger and controlled withdrawals exist; Mobile Money deposit matching and its screens are built; no provider integration or callback function, so the investor option stays off |
| Direct investor buy/sell | [x] Quote-based buy/sell and SQL tests exist |
| Portfolio | [~] Holdings/current valuation foundations exist; full portfolio specification remains |
| Hub and stock operations | [~] Delivery, lots, quarantine, collections, transfers, stocktakes and quality inspections exist; grading and batch genealogy remain |
| Pricing | [~] Price windows, history, override and pricing rules exist; rules are not applied to investor trades |
| Notifications | [~] Outbox, templates, dispatcher and pg_cron scheduling exist, including a price alert to every active investor; email is wired (Resend or webhook) and SMS goes through a generic webhook; no SMS aggregator is chosen and no live delivery is verified; investors can opt out of price alerts |
| Reports and analytics | [~] Nine report tabs with CSV, an overview, an auditor portal and a printable statement; PDF and investor-level reports remain |
| Marketplace and buy-back | [~] Wallet-funded buy-back and investor marketplace are built and tested; expiry is scheduled (`20261215130300`); Mobile Money and bank funding wait on the provider decision |
| Referrals and bulk buyers | [~] Referral earnings are calculated only; bulk offers can be negotiated and fulfilled from stock, with no money movement |
| Farmer procurement and settlement | [~] Payouts, outright credit, advances, adjustments and statements exist; settlement from third-party sales remains |
| Governance and compliance | [~] Some RLS, audit and maker-checker controls exist; broader governance remains |
| Production readiness / UAT | [V] Not established by repository CI alone |

## 2. Original technical proposal — requirements

### 2.1 User roles and access (proposal section 3)

- [x] Investor authentication and investor-facing screens.
- [~] Corporate investor role/KYC path; complete corporate account and bulk-trading experience remains.
- [~] Farmer records and hub registration; `/farmer` gives a farmer with a login their deliveries, amounts owed and payments. No farmer sign-up, profile editing or dispute channel.
- [x] Hub manager role and hub operations screens.
- [~] Platform admin screens for KYC, prices, deposits, withdrawals, quarantine and collections; not every admin responsibility is covered.
- [~] Marketing agent: referral code, sign-up attribution (a code can be claimed only by a new account), agent screen and admin screen. Earnings are a calculated figure (`referral_bonus_ugx`, default 0); no ledger entry is made and nothing is paid. The programme is still deferred in the business decisions (§4).
- [~] Bulk buyer: submit an offer (quantity and price per kg), see its status, cancel it; an admin other than the buyer moves it to under review, accepted or rejected with a note. Acceptance reserves nothing and settles nothing.
- [x] Auditor role and read-only portal at `/auditor` (the admin Reports screen without admin rights). The report catalogue is in §2.8.
- [V] Verify permissions for every role with positive and negative RLS tests.

### 2.2 Module 1 — Investor onboarding and KYC

- [x] Email OTP sign-in/account creation.
- [~] Phone capture exists, and an investor can now change their own number from Account with no approval (`20261219130000`; the old number and the email are told, waiting texts follow the number). The proposal's phone OTP verification, which would prove they own the new number, is not evidenced.
- [x] Individual KYC submission and identity-document uploads.
- [~] Corporate KYC path; full corporate lifecycle remains incomplete.
- [x] Admin KYC review and approve/reject workflow.
- [~] KYC outcome notification events queue; delivery depends on provider setup.
- [ ] Document expiry, renewal and re-verification.
- [~] Complete KYC decision history and resubmission lifecycle needs verification.
- [ ] External NIRA/identity-provider verification, if required and approved.
- [ ] Complete profile capture for all proposal fields, including next-of-kin details.
- [x] Investor statuses: pending verification (the KYC status), active, restricted, suspended and closed.
- [x] Activity-specific restrictions (buying, selling, withdrawals, collections); a restricted investor keeps read access.
- [x] Audited restriction application/removal with actor, reason and timestamp (`account_status_events`).
- [V] Verify private document storage, access, retention and deletion policy.

### 2.3 Module 2 — Trading engine

- [x] Investor buy/sell through server-generated time-limited quotes.
- [x] Quote price lock and expired-quote rejection.
- [x] Buy checks available hub stock and wallet funds.
- [x] Sell checks investor-owned quantity.
- [x] Money and stock movements use database transaction functions.
- [x] Trade fee represented; confirm configured amount against proposal's UGX 1,000.
- [x] Trade records and transaction-history foundations.
- [~] Digital receipt: the Receipts screen lists each movement with a reference derived from its journal entry, the trade confirmation shows it, and it is sent by SMS/email once a provider is set; there is no downloadable file.
- [~] Out-of-stock and availability controls exist; verify all market views and edge cases.
- [x] Investor-to-investor secondary marketplace (`20261211242200_marketplace`, 55 checks); wallet-funded, and both parties must hold the commodity at the same hub.
- [x] Counteroffers and seller acceptance/rejection: a buyer offers at or below the asking price and the seller accepts or rejects; a seller cannot counter a counter.
- [x] Luba investor buy-back request and approval workflow (`20261211242100_buyback`, 50 checks).
- [~] Conditional deferred-settlement buy-back is built; expiry is tested and scheduled every five minutes from 15 December 2026 (see §3.8); before that a lapsed arrangement kept the produce reserved.
- [~] Bulk buyer offer is built; the negotiated purchase is not: no counter-price, margin check, reservation or settlement.
- [~] Marketplace payment confirmation and ownership transfer are built and tested; listing expiry is scheduled from 15 December 2026 (see §3.8).
- [V] Verify concurrency, retries, stale quotes and partial stock cases.

### 2.4 Module 3 — Portfolio and holdings

- [x] Investor holdings and quantities represented in stock/holding model.
- [x] Holdings associated with hubs and lot-ownership foundations.
- [~] Current UGX valuation using published prices.
- [~] Transaction history exists across wallet/trading screens; consolidated history needs verification.
- [x] Cost basis and total invested capital — `lot_costs` / `lot_cost_balances`, `get_investor_portfolio()` (migration `20261211240400`), Portfolio screen.
- [x] Realised profit/loss — `realised_pnl_ugx` per commodity, released on sale and on collection.
- [x] Unrealised profit/loss distinguished from withdrawable cash — shown as "gain if you sold today", never as balance.
- [ ] Historical valuations and performance over time.
- [x] Daily storage weight-loss process at agreed/configured rate — `post_daily_storage_loss()`, scheduled by `20261211240500`. **Rate itself is still an open decision** (§5).
- [x] Transparent storage-loss and storage-charge allocation on statements — `get_statement_money` / `get_statement_stock` kinds, Portfolio "storage charged" line.
- [~] PDF portfolio statement: the monthly Statement screen has print styles (Save or print, then Save as PDF in the browser); no PDF is generated or stored.
- [~] Collection request/release exists; full storage choice and loss experience remain incomplete.
- [ ] Investor view of backing lots, warehouse, source and traceability.
- [ ] Multi-commodity historical portfolio valuation snapshots.

### 2.5 Module 4 — Hub and warehouse management

- [x] Hub and hub-manager data/access foundations.
- [x] Farmer register through hub operations.
- [x] Farmer delivery intake.
- [x] Stock lots identify Luba, farmer/consignment and investor ownership.
- [x] Accepted/rejected/quarantine quantity foundations.
- [x] Quarantine decision workflow with audit controls.
- [x] Hub stock and lot visibility foundations.
- [x] Collection request, reservation, approval and release-code workflow.
- [~] Partial collection has limitations; verify quantity-level partial pickup.
- [x] Farmer payout: request → approval by a different admin → recorded transfer, and buying produce out of consignment (migration `20261211241400`, Admin → Farmers).
- [x] Inter-warehouse transfer request, approval, dispatch, transit and receipt (`20261212203000_hub_transfers`, 35 checks; Admin → Transfers and the Hub screen). Luba-owned stock only for now: investor cost basis and farmer payables do not follow a lot to another hub.
- [~] Partial receipt and closing a shortfall are built, and writing off stock that never arrived takes a proposal by one admin and a confirmation by a different one (`20261213100000`). A structured investigation (evidence, assignment, outcome) is not.
- [~] Quality inspections and recorded loss exist (`20261213193000`); grading templates, photos, reinspection and disputes do not.
- [~] Outcomes for rejected stock are recorded (`20261218110000`); there is no separate damaged-stock state.
- [ ] Configurable normal and exceptional storage losses.
- [~] Stocktake count, submit and approval per hub (`20261213190000`, `210000`); approval is refused if stock arrived after the snapshot (`20261215130200`, test `37`); nothing schedules them.
- [x] Stocktake variances need a reason and approval by a different admin from the submitter (test `37`).
- [ ] Batch splitting/merging with traceable genealogy.
- [x] Hub throughput and stock movement report (`report_stock_movements`, Admin → Reports and the auditor portal; CSV).
- [ ] Transport, delivery and proof-of-delivery workflow.

### 2.6 Module 5 — Pricing engine

- [x] Commodity catalogue and published price records.
- [x] Investor buy/sell price data and current-price read model.
- [x] 09:00 and 21:00 price-window foundations.
- [x] Emergency price override with reason/audit foundations.
- [x] Price history protected from silent rewriting.
- [x] Commodity active/unavailable controls.
- [x] Missed-price-window detection and admin alert events.
- [~] Price publication remains a human action; automated price publication is absent.
- [x] Investor price-change notifications (`20261212170000`): publishing a price queues one SMS and one email per active investor, idempotent per price and recipient. It is one message per commodity per publication with no batching (open, §5); investors can turn the text and the email off from Home → Notification settings (`20261219110000`, enforced where the alert is queued); delivery depends on provider setup.
- [ ] Five price channels: farmer purchase, investor selling, investor buy-back, bulk buyer and third-party marketplace.
- [~] Pricing rules exist (`20261213200000`) for suggested quotes; verify which dimensions they cover.
- [~] Bulk offers have negotiated price and quantity with a message thread; the buyer must agree to negotiated terms before an admin accepts (`20261215130000`); no margin calculation or expiry.
- [ ] Gross spread/net profitability after storage, handling, financing, loss and fees.
- [ ] Historical price and channel analytics (daily/weekly/monthly/yearly).

### 2.7 Module 6 — Payments and wallet

- [x] Individual UGX wallet and double-entry ledger foundations.
- [x] Bank deposit proof submission and admin review/credit.
- [x] Withdrawal requests with amount/fee controls and reserved payable balance.
- [x] Saved Mobile Money and bank payout destinations.
- [x] Destination validation, cooldown and destination snapshot on withdrawal.
- [x] Withdrawal approval and payout separated; approver cannot record own payout.
- [x] Higher-value additional approval; confirm threshold against approved policy.
- [x] Failed/rejected/cancelled withdrawal paths return held funds in tested flows.
- [~] Mobile Money deposit intents, matching, an exception queue and expiry exist in the database and are tested (`24_momo_deposits`, 64 checks; a correct payment after the deposit's time is credited, `20261219090000`); there is no provider integration and no callback Edge Function. The screens exist (see below); the investor option is switched on with `VITE_MOMO_DEPOSITS_ENABLED=true` once both are live.
- [ ] Airtel Money integration.
- [ ] Production MTN MoMo/aggregator integration and verified callbacks.
- [ ] Automated bank statement/API confirmation.
- [~] Callback matching and a manual unmatched-payment queue exist (§3.9); no provider calls them and there is no settlement-file reconciliation.
- [ ] Split payment (wallet plus external provider).
- [~] Refund and reversal workflows linked to original transactions (marketplace and buy-back fee refunds; marketplace trade reversal). Buy-back reversals and storage-fee refunds do not exist.
- [~] Farmer settlement disbursement workflow — recorded against the ledger with a reference and three-person control; **the money is sent by hand** (MoMo/bank), no provider integration. Same gap as investor payouts.
- [ ] Provider-independent payment adapters and provider administration.
- [V] Test webhook authentication, idempotency, duplicate callbacks, outages and reconciliation in provider sandbox.

### 2.8 Module 7 — Reports and analytics

- [~] Operational queues, histories and transaction data exist in individual screens.
- [~] Investor PDF portfolio statement: printable monthly Statement screen; no generated PDF.
- [x] Platform-wide revenue, trade volume and executive summary (Admin → Reports: `report_revenue`, `report_trade_volume`, `report_executive_summary`; CSV).
- [x] Per-hub inventory and stock movement reports (`report_inventory`, `report_stock_movements`).
- [x] KYC review/approval audit report (Admin → Reports → KYC audit trail; CSV).
- [x] Exportable transaction log for audit/regulatory review (`report_transaction_log`, flattened journal lines; CSV).
- [x] Bulk buyer offer history (`report_bulk_offers`).
- [~] Notification dispatch report (`report_notification_dispatch`): by date range only; no channel, status or recipient filter.
- [~] Farmer settlement report (`report_farmer_settlements`); procurement and consignment-position are not separate reports.
- [ ] Investor holdings, realised/unrealised P&L and performance reports.
- [x] Buy-back and secondary-market reports (Admin → Reports → Marketplace trades / Buy-backs; CSV).
- [ ] Payment reconciliation, deposits, withdrawals, refunds and exception reports.
- [~] An executive summary report exists; a dashboard does not.
- [x] Dedicated auditor/regulator read-only reporting portal (`/auditor`).
- [~] Reports export as CSV only; access is admin and auditor; most take a date range; retention requirements are undefined.

### 2.9 Investor journey and module interaction

- [x] Sign in and investor account entry.
- [x] KYC submission/admin decision foundations.
- [x] Bank deposit proof and wallet credit after review.
- [x] Browse current commodity prices.
- [x] Buy against wallet and available stock.
- [~] Storage choice/collection; full storage and loss experience remains incomplete.
- [~] Monitor holdings and current value.
- [x] Direct sell-back through platform trade flow.
- [x] Request withdrawal to saved destination with approval/payout recording.
- [~] SMS/email events queue for selected events, but providers are not configured. **A farmer with no account is now reached by SMS to the number the hub registered**; a farmer with no valid number is reached by nothing and there is no fallback (see §5).
- [V] End-to-end acceptance tests for the full investor journey, including failure/recovery.

### 2.10 Security and user protection

- [x] Server-side role model and RLS helpers.
- [x] Row-level security on application data.
- [x] Money and stock mutation through server-side database functions.
- [x] Append-only protection for core ledgers and important history.
- [x] Private KYC storage and short-lived signed access in reviewed app.
- [x] Frontend idle-session sign-out.
- [x] Maker-checker controls for selected bank deposit/withdrawal workflows.
- [x] Staff (platform admin, hub manager, auditor) cannot trade, deposit or hold investor roles; enforced in the database (`20261212210000`, `32_staff_do_not_trade`).
- [x] Explicit table and function grants, pinned by `24_data_api_grants` and `25_service_role_function_grants`; `anon` reads only `public_price_board()` and `public_site_content()`.
- [~] Audit log exists and can now be read: **Admin → People → Audit trail** and a section of the Auditor portal show who changed what and when, with before and after, filtered by table, record, person and date, with CSV (19 December 2026, `20261219120000`). Still to verify: coverage. 49 tables are audited by trigger plus five business events written directly; the ledger, trades and price history are append-only instead, and notification records are not audited.
- [ ] Phone OTP at sign-up as described in proposal.
- [ ] TOTP or independent second factor.
- [ ] Explicit rate limiting/abuse controls for authentication, OTP and sensitive endpoints.
- [ ] Security monitoring, alerting and incident response.
- [ ] Data retention, privacy, backup and recovery procedures.
- [V] Verify TLS, Supabase configuration, secrets, storage policies, grants and production RLS.
- [V] Independent security review/penetration test.
- [V] Load and resilience testing.

## 3. Expanded business model — agreed direction

### 3.1 Two business models and ownership

- [~] Outright farmer purchase: ownership/lot foundations exist; purchase pricing, farmer payable and settlement lifecycle remain.
- [~] Farmer consignment: ownership can be recorded; sale, commission, advance recovery and settlement remain.
- [x] Stock model distinguishes Luba, farmer and investor ownership.
- [ ] Complete third-party marketplace for farmer-owned/consigned produce (the investor-to-investor marketplace is built; selling farmer consignment through it is not).
- [ ] Ownership reconciliation across warehouse, lot, investor and marketplace transactions.

### 3.2 Farmer procurement and settlement

- [x] Farmer register and hub-level records.
- [x] Delivery intake records quantities and ownership arrangement.
- [~] Accepted/rejected/quarantined quantity controls; full quality grading/dispute process remains.
- [~] Credit terms with a second admin (`20261213240000`); immediate payment flow needs verification.
- [x] Farmer payable workflow with paid/outstanding amounts and payment history — `farmer_payable` account, `get_farmer_payables()`, `farmer_payouts` with its status history. **No due date**: whether a settlement deadline exists is an open decision (§5).
- [x] Farmer settlement approval — three-step payout, and a requester cannot approve their own (§2.10).
- [x] Hub-side payout panel — what each farmer at this hub is owed, what is already on
      its way, and a Pay button that opens the same request dialog the admin screen
      uses. Approval and sending still need a different admin; a hub manager can ask,
      not pay. A farmer whose lots have no agreed price shows "nothing payable yet"
      with the reason, because being owed nothing *yet* is not being owed zero.
- [x] Farmer settlement statement and breakdown for admins (`20261213183000`, `270000`).
- [~] Farmer settlement statements — a farmer sees their own deliveries, amounts owed, what is on its way and every payment with its reference (`/farmer`, migration `20261211241800`); a printable statement for a farmer is not built.
- [x] Farmer is told when money is sent or a payment is cancelled — `farmer_payout_paid` / `farmer_payout_cancelled`, by SMS to the register number when the farmer has no login.
- [x] Consignment advances requested by one admin and approved by another (`20261213180000`).
- [~] `recover_consignment_advance()` exists with no screen.
- [~] Charges and deductions can be recorded as adjustments; not configured rates.
- [~] Commission or charge on buy-out (`20261213280000`); verify the methods supported.

### 3.3 Quality, grading and acceptance

- [~] Basic quantity acceptance/rejection/quarantine foundations.
- [ ] Commodity-specific quality measures (moisture, impurities, damaged grain).
- [ ] Grade definitions and grade-linked prices.
- [ ] Inspection photos/evidence and farmer acknowledgement.
- [ ] Reinspection by authorised independent person.
- [ ] Preserved inspection history, dispute outcome and final accepted/payable quantity.
- [x] Rejected produce disposition: returned, held pending dispute, disposed of or sold as salvage (`20261218110000`, test `45`). No money is posted.

### 3.4 Warehousing, stock ownership and traceability

- [x] Multiple hub and lot ownership foundations.
- [x] Available, reserved, quarantined and in-transit stock states.
- [~] Collection/lot movement tracking; transfers between hubs are built for Luba-owned stock only.
- [~] Inter-warehouse transfer with discrepancy handling: built for Luba-owned stock; a shortfall is closed by a two-admin write-off. Investor- and farmer-owned stock cannot be transferred yet.
- [ ] Damaged-stock state and handling.
- [ ] Configurable normal versus exceptional storage losses.
- [~] Built as stocktake sessions (see §2.5).
- [ ] Batch splitting/merging and genealogy.
- [ ] Multi-unit support (kg, tonnes, bags, bulk), packaging and tare history.
- [ ] Full lot traceability from farmer delivery to final destination.

### 3.5 Commodity catalogue and configuration

- [~] Commodity records and active/inactive controls.
- [ ] Categories, subcategories and varieties.
- [ ] Quality templates, packaging and storage requirements.
- [ ] Configurable storage/handling rates and pricing rules.
- [ ] Seasonal availability, location pricing and minimum quantities.
- [ ] Suspended/discontinued lifecycle beyond simple active status.
- [ ] Historical configuration snapshots on transactions.

### 3.6 Pricing and commercial revenue

- [~] Base buy/sell pricing, scheduled publication and emergency override.
- [ ] Five distinct price channels (farmer, investor, buy-back quote, bulk offer and marketplace asking price each exist as separate records, but there is no channel-aware price engine).
- [ ] Negotiated prices scoped to customer, commodity, quantity, agreement and validity.
- [ ] Margin calculations and higher approval below margin thresholds.
- [ ] Historical price and profitability analytics.
- [~] Configurable revenue streams: trade, marketplace, buy-back and storage fees are settings; consignment commission is applied per adjustment or buy-out; delivery charges do not exist.
- [~] Fee payer configurable as seller or buyer for the marketplace (`20261221100000`); "both" is not built.
- [~] Each marketplace offer keeps the fee and payer it was made under; other transaction types need verification.

### 3.7 Investor portfolios

- [~] Holdings, available/reserved quantities and current-price foundations.
- [x] Total invested and cost basis (Portfolio screen, `get_investor_portfolio()`).
- [~] Current market value is shown; historical valuations are not stored.
- [x] Realised and unrealised P&L, kept separate from withdrawable cash.
- [x] Storage charges, losses and transaction fees in statements (`get_statement_money`, `get_statement_stock`).
- [ ] Performance over time.
- [ ] Investor visibility of backing lots and warehouses.
- [~] Downloadable statements: printable only (see the PDF statement line above).

### 3.8 Investor buy-back and secondary marketplace

- [x] Buy-back request to Luba, including accept all/part/none. (`request_buyback()`
      reserves what is asked for; `quote_buyback()` may buy part of it and releases
      the rest; the investor accepts or declines — `20261211242100_buyback`.)
- [x] Capacity/funding checks before Luba accepts a buy-back. (`_buyback_available_ugx()`
      = `platform_trading` cash less amounts promised to arrangements in progress;
      a funded quote above it is refused, and re-checked again at settlement.)
- [x] Immediate/funded buy-back settlement. (Accepting a funded offer settles it on
      the spot — ownership and money move in one transaction.)
- [x] Conditional deferred-settlement arrangement with price/deadline. (`buyback_matches`
      carries the price and `due_at`; a funded row cannot have a deadline and a
      conditional one cannot lack it — a database constraint, not a convention.)
- [~] Expiry releases reservation, restores availability and leaves ownership with investor.
      (`expire_buyback_matches()`, plus `run_buyback_expiry()` for an admin to run by hand. **Until 15 December 2026 nothing scheduled or called either**; `20261215130300` now runs it every five minutes.
      Nothing is owed to the investor for a missed date: it is a deadline, not a debt.)
- [x] Indicative buy-back price and authorised negotiation/approval. (The investor asks
      at their price; only an admin can quote, and the investor must accept the quoted
      price — so no client can create an obligation for Luba.)
- [x] Investor acceptance locks final price and terms. (Price and quantity live on the
      match; accepting settles it and the row can no longer change.)
- [x] Investor-to-investor listing and asking price. (`create_listing()`; the seller
      sets the price, and the listing is visible to every signed-in investor.)
- [x] Buyer acceptance/counteroffer; seller accept/reject. (`make_listing_offer()`
      at the asking price or below, `reject_listing_offer()`, `withdraw_listing_offer()`; a buyer can withdraw an offer from the Marketplace screen.)
- [x] Accepted offer locks price/quantity without changing general published price.
      (The price lives on the offer; `commodity_prices` is untouched — the marketplace
      screen shows the published price beside it so the two are never confused.)
- [x] Payment confirmation before ownership transfer. (Wallet balance is checked when
      the offer is made *and* again at `accept_listing_offer()`, which moves the money
      and the stock in one transaction; a buyer whose funds have gone blocks the sale.)
- [~] Reservation release on failed/expired payment. (Withdraw, reject, cancel and
      `expire_listings()` all return the reserved grams to the seller. `expire_listings()` is scheduled like the buy-back expiry above.)
- [x] Configurable marketplace transaction fee. (`marketplace_fee_bps`, default 100 =
      1%, charged to the buyer on top of the price so the seller receives it in full.)
- [~] Funding by Mobile Money or bank: the buy-back and the marketplace are wallet-only until the provider decision (§5).

### 3.9 Investor payments, wallet and withdrawals

- [x] UGX wallet and ledger foundations.
- [x] Withdrawal to registered bank or Mobile Money destination with controls.
- [~] Mobile Money/bank methods represented; provider execution and reconciliation incomplete.
- [~] Investor deposits (database side only; nothing calls the matcher yet): a recorded deposit intent with a reference to quote, matched by an
  idempotent callback. Unmatched, duplicated, late and wrong-amount deposits go to an
  exception queue an admin works by hand; nothing is credited to a guess. Money in without
  a provider call is still unsigned off by the aggregator (see below).
- [x] Deposit screens: Wallet → Add money → Mobile Money (`MomoDepositDialog`) starts a deposit and
  shows the reference to quote; **Your Mobile Money deposits** (`MomoDeposits`) lists waiting and
  expired ones and cancels a waiting one; Admin → Deposits → **Mobile Money not matched**
  (`UnmatchedDeposits`) places a payment by crediting an investor or holding it in suspense, and
  the tab badge counts open ones. Hidden from investors until `VITE_MOMO_DEPOSITS_ENABLED=true`.
- [ ] Split payments across wallet and external method.
- [ ] Partial/failed-payment lifecycle.
- [~] Refund/reversal with reason, approval, original-transaction link and audit trail (fee refunds and marketplace trades only).
- [ ] Multi-provider adapter and provider management.
- [~] Automated reconciliation and exception queue: the callback side and a manual
  unmatched-deposit queue are in place; polling a provider's transaction list and matching
  a whole day's settlements is not.
- [ ] Configurable withdrawal processing expectations by method/approval path.
- [V] Verify failed payout recovery and reconciliation with real provider test environment.

### 3.10 Collection, delivery and logistics

- [x] Collection request/reservation/approval/release foundations.
- [~] Partial collection needs implementation or explicit verification.
- [ ] Full collection: ownership, eligible quantity, warehouse, preparation/weighing, recipient proof and stock/holding updates.
- [ ] Collection reservation expiry/cancellation and applicable charges.
- [ ] Delivery to investor address.
- [ ] Delivery coverage, disclosed charges, dispatch, tracking and proof of delivery.
- [ ] Partial/failed delivery and discrepancy process.
- [ ] Transporter registration, verification, vehicles, drivers, scheduling and assignment.
- [ ] Delivery costs, transporter payment and per-delivery profitability.
- [ ] Delivery claims/disputes for lost, damaged, delayed, incomplete or incorrect deliveries.

### 3.11 Financial governance and permissions

- [~] Maker-checker controls for selected sensitive operations: bank deposits, withdrawals, farmer payouts, role changes, transfer write-offs and bulk offers. Fee refunds, trade reversals, advance recovery and obligation cancellation also need a second admin. Manual commercial sales do not.
- [ ] Configurable approval thresholds by transaction type and amount.
- [x] Maker cannot approve own request across every sensitive operation — enforced in `approve_role_change()`, `review_withdrawal()`, `complete_withdrawal()` and `complete_farmer_payout()`, the disbursement, outright-credit and staff-invite approvals, and, from `20261213100000`, `close_hub_transfer_discrepancy()` (the confirmer differs from the proposer and from whoever dispatched or received the transfer) and `review_bulk_offer()`. Covered by tests in `02`, `16`, `20`, `31` and `33`.
- [ ] Additional authoriser above thresholds.
- [ ] Separate platform administration, finance, warehouse, farmer procurement, investor support and compliance permissions.
- [x] Staff do not trade (`docs/BUSINESS_DECISIONS.md` §11.3): a role-separation rule in the database.
- [x] Permission administration and assignment workflow — Admin → Roles; every grant or revocation is requested by one admin and approved by another (`20261211241900`). Clients have no write access to `user_roles`.
- [ ] Full audit coverage for sensitive financial/stock operations.
- [~] Stock losses, stocktakes, settlement adjustments, fee refunds and trade reversals need a second admin; manual commercial sales and rejected-stock outcomes do not.

### 3.12 Investor verification and account controls

- [x] KYC submission, document upload and authorised review foundations.
- [~] KYC status exists, but is not the complete account-status lifecycle.
- [ ] Verification gates configurable by investor category and activity.
- [ ] Document expiry and renewal.
- [ ] Full review history and reasons.
- [x] Account statuses: pending verification, active, restricted, suspended, closed.
- [x] Granular activity-specific restrictions.
- [x] Authorised apply/lift controls with reason, actor and timestamp (Admin → Users).

## 4. Deferred features — not initial-release commitments

- [D] Corporate and institutional investor accounts (initial focus is individual investors; architecture should remain extensible). A `corporate_investor` role and a corporate KYC path already exist.
- [D] Referral programme, commissions and rewards. **Built ahead of the decision** (§2.1): codes, attribution and a calculated earning exist; the bonus is 0 and nothing is paid. Needs a decision (§5).
- [D] Commodity insurance.

## 5. Open business decisions and specifications

Keep these open until the business owner records a decision. Do not silently convert them into defaults.

- [?] Investor complaints/dispute management: initial-release scope and workflow.
- [?] Actual commission, marketplace, investor transaction, storage/handling and delivery rates.
- [?] Farmer settlement timelines and standard policy beyond agreement-specific terms.
- [?] Buy-back eligibility, pricing inputs, settlement deadlines, capacity limits and operating parameters.
- [?] Payment provider selection, integrations and reconciliation procedure.
- [?] Delivery coverage, pricing, service levels and transporter agreements.
- [?] Governance roles, approval limits, thresholds and segregation-of-duties configuration.
- [?] Applicable regulatory, tax, commodity-trading, investor-protection and financial-services obligations.
- [?] Detailed operational, financial, inventory and investor reporting requirements.
- [?] Implementation priorities and release sequencing.
- [?] Launch commodities.
- [?] Exact storage-loss allowances and charge rates by commodity (also noted in `CLAUDE.md`).
- [?] Detailed marketplace moderation rules left open in the business decisions document.
- [?] Referral programme: whether to launch it, the bonus per activated referral, and who pays it and when.
- [?] Bulk buyer offers: whether acceptance should reserve stock and lead to a negotiated sale with a margin check, or stay a record.
- [?] Investor price alerts: one SMS and one email per commodity per publication today; whether to batch or throttle (investors can already opt out), and who bears the SMS cost.
- [?] Whether staff may also be farmers (business decisions §11.3).

## 6. Proposal six-month timeline — readiness

The proposal's timeline is a proposed sequence, not evidence that milestones are complete.

- [~] Weeks 1–2 setup/design: repository/database foundations exist; signed-off requirements, infrastructure readiness and approved wireframes need evidence.
- [~] Weeks 3–5 registration/KYC: core individual KYC exists; phone OTP, all roles and account management incomplete.
- [~] Weeks 6–8 trading: direct buy/sell, buy-back and the investor marketplace exist with SQL tests; downloadable receipts remain; expiry is scheduled.
- [~] Weeks 9–11 hub: deliveries, lots, quarantine, collections, farmer payouts and hub transfers exist; grading, stocktaking and independent stock adjustments remain.
- [~] Weeks 12–14 payments: bank proof and withdrawal workflows exist, and Mobile Money deposit matching exists in the database; MTN/Airtel live integrations, the callback function, deposit screens and reconciliation remain.
- [~] Weeks 15–17 portfolio/pricing/notifications: price windows, the alert queue, investor price alerts, scheduled storage loss, cost basis and portfolio exist; an SMS aggregator, live delivery and alert controls remain.
- [~] Weeks 18–20 reports/QA: nine admin and auditor report tabs with CSV, an auditor portal and a printable monthly statement exist; a generated PDF, a management dashboard, investor-level and reconciliation reports, security testing and load testing remain.
- [ ] Weeks 21–24 UAT/go-live: signed UAT, staff training, production deployment and live investor/trade acceptance evidence are not present in the reviewed repository.

## 7. Verification and release gates

Before marking a requirement **Implemented — verified**, attach appropriate evidence:

- [ ] Database migration applies cleanly to a fresh local database.
- [ ] SQL tests cover money/stock invariants, permissions, idempotency, failure paths and concurrency where relevant.
- [ ] Frontend lint, typecheck and production build pass.
- [ ] RLS and role permissions tested with each relevant role, including denied access.
- [ ] Supabase branch/staging deployment tested; local PostgreSQL stubs are not a substitute.
- [ ] External provider sandbox tests include duplicate callbacks, timeouts, failures and reconciliation.
- [ ] User-facing workflow passes UAT with realistic test accounts/data.
- [ ] Audit history and operational exception handling reviewed.
- [ ] Production configuration, secrets, backups, monitoring and recovery checked.
- [ ] Business owner signs off operational, commercial, accounting or compliance rules requiring decisions.

### Repository verification notes

- GitHub Actions CI runs database tests and frontend lint/typecheck/build; the inspected run completed successfully. CI passing is not staging deployment, UAT or production readiness.
- Tests, run on 13 December 2026 at `39caa2a`: the SQL suite is 34 files and 815 checks against a database built from all 50 migrations (`python supabase/tests/run.py`); the frontend has lint clean, Vitest at 15 files and 132 tests, and a successful build. The SQL files cover the ledger, withdrawals, payout destinations, trading, notifications, price windows, storage loss and cost basis, schedules, platform settings, statements, farmers, account status, reports, role maker-checker, buy-back, the marketplace, explicit grants, Mobile Money deposits, the public price board, website content, price alerts, referrals, bulk offers and auditor exports, hub transfers, staff-do-not-trade and the three review gaps.
- Email is wired (Resend or webhook) and SMS is sent through a generic webhook when `SMS_PROVIDER=webhook` is set. With no provider configured the senders throw, so rows stay queued and visible in `notification_outbox_problems`. No live delivery has been verified.
- The price-window checker queues alerts; an authorised person still publishes prices.
- Tests, run on 15 December 2026: SQL 37 files and 855 checks against all 70 migrations; Vitest 24 files and 208 tests; lint clean; build succeeds.
- `fulfil_bulk_offer()` requires an accepted offer from `20261215120000`; before that it could be called on any open offer and failed on accepted ones. Covered by `35_bulk_fulfil_requires_acceptance`.
- Tests, run on 29 December 2026 at `88c20b5`: SQL 66 files and 1,374 checks against all 103 migrations; Vitest 70 files and 856 tests plus 11 expected failures; lint clean; build succeeds. The older test figures and notes here are history.
- Verify README migration references against actual migration filenames when updating documentation.
- Time is Kampala time. The database runs in UTC, so any date derived for a person — references, "expired on", collection slots, statements — is converted with `at time zone 'Africa/Kampala'`; plain `::date` names the wrong day for anything after 21:00 EAT. On screen, dates and times go through `dateOnly`, `dateTime` and `timeOnly` in `src/lib/format.ts`, which pin the zone, so a handset set elsewhere cannot show a different day from another handset.
- Several statuses in this checklist were stale in its first revision (cost basis, realised/unrealised P&L, storage loss and charges were marked not started although migrations `20261211240400`–`20261211241100` delivered them). Check the migration list before marking an item open; a tracker that under-reports what exists hides the real gaps.
- `ANALYSIS.md` was refreshed on 15 December 2026. It is still a point-in-time analysis, so refresh it again before major release decisions.
- Found while reconciling (13 December 2026): (1) no pg_cron job, Edge Function or screen runs `expire_buyback_matches()` or `expire_listings()`; (2) `update_platform_settings()` was reached from a screen only through the referral bonus; **fixed 19 December 2026**: Admin → Platform → Settings now edits every other setting; (3) these functions had no screen: the Mobile Money ones (**built 19 December 2026**, hidden until the aggregator is live), `set_opening_cost`, `get_uncosted_holdings` and `get_cost_basis_status` (**built 19 December 2026**: Admin → Platform → Settings → Produce with no recorded cost), and still `withdraw_listing_offer`, `cancel_role_change` and `post_exceptional_loss`. Items (1) and (2) are the ones most likely to matter at launch.

## 8. Maintenance rules

1. Update this checklist in the same pull request/commit as a feature that changes its status.
2. A UI component alone is not proof the underlying workflow is complete.
3. A database table or enum alone is not proof the end-to-end workflow is complete.
4. Mark external integrations **Needs verification** until tested with provider sandbox/production credentials.
5. Keep deferred and open items separate from implementation backlog.
6. Record new decisions in `docs/BUSINESS_DECISIONS.md`; link resulting implementation tasks here.
7. Do not mark a requirement complete solely because CI passes.
8. If a requirement is split across stages, leave it **Partial** and list remaining acceptance criteria.

---

**Document status:** Master checklist created from the proposal, working business decisions and repository review, and revised on 13 December 2026 (see the line under the title). It is not a final scope freeze or production sign-off.
