# Changelog

## 27 December 2026 — Two-person adjustments and safe retries

- Settlement adjustments are requested by one admin and approved by another (**Admin → Farmer payouts**).
- A retried manual sale, farmer payout request or bulk offer is recorded once. Migration `20261227215616_adjustment_approval_and_sale_retry`, test `63`.

## 27 December 2026 — Refund and reversal notifications

- The person refunded, or both sides of a reversed trade, are now notified. Migration `20261227160000_reversal_notifications`; redeploy `dispatch-notifications`.

## 27 December 2026 — Fee refunds and trade reversals

- **Admin → Refunds and reversals**: refund a marketplace or buy-back fee, or reverse a marketplace trade while the buyer still has the produce and the seller's wallet covers the money. A different admin approves. Migration `20261227150000_refunds_reversals`, test `62`.

## 27 December 2026 — Manual sales, obligation cancellation, withdrawing role requests

- **Admin → Commercial sales → Record a sale** (Luba stock only).
- Cancelling a farmer obligation now takes two admins (**Admin → Farmer payouts**). Migration `20261227140000_obligation_cancel_approval`, test `61`.
- **Withdraw** on your own pending role change.

## 27 December 2026 — Two-person advance recovery

- **Admin → Farmer payouts → Advance recovery**: record that an advance was deducted from deliveries, or repaid by mobile money or bank. A different admin approves. Migration `20261227130000_advance_recovery_approval`, test `60`.

## 27 December 2026 — Close single-person money and stock actions

- `record_consignment_advance`, `record_outright_credit`, `pay_farmer_obligation`, `recover_consignment_advance` and `post_exceptional_loss` can no longer be called by signed-in users. Use the two-person request and approve flows. Recovering an advance got its own two-person flow later the same day (above). Migration `20261227120000_close_single_person_money_actions`, test `59`.

## 24 December 2026 — Auditors are read-only

- `run_listing_expiry()` and `run_momo_deposit_expiry()` are admin only, and an auditor viewing staff invites no longer marks lapsed ones expired. Migration `20261224090000_auditor_read_only`, test `58`.

## 23 December 2026 — Marketplace and buy-back reports, manual buy-back expiry

- **Admin → Reports → Marketplace trades** and **→ Buy-backs**, with totals and CSV, also in the auditor portal. Migration `20261223120000_marketplace_buyback_reports`, test `57`.
- **Admin → Buy-backs → Run expiry now** calls `run_buyback_expiry()`.

## 23 December 2026 — Luba chooses who pays the marketplace fee

**Added**
- **Admin → Platform → Settings → Marketplace → Who pays the marketplace fee**: *The buyer, on top of the price* (as before, and the default) or *The seller, taken from the price*. Migration `20261221100000_marketplace_fee_payer`, test `56_marketplace_fee_payer` (20 checks).
- The choice is copied onto each offer when it is made (`listing_offers.fee_payer`). Switching the setting does not change offers already waiting, and every completed trade keeps the arrangement it ran under. The `offer_adds_up` constraint now checks the numbers against that arrangement.
- The Marketplace screens say who bears the fee: the seller's incoming offers, the accept confirmation, the buyer's offer preview and open offers, and the Sell dialog. `get_my_listings()` and `get_my_offers()` return the payer (and the fee, for sellers).

**Not changed**
- `accept_listing_offer()`: it already debited the buyer's total, credited the seller's net and the fee to fee revenue, and those three numbers are now set when the offer is made.
- "Both share it" (BUSINESS_DECISIONS 6.6) is not built.

## 21 December 2026 — Fees on the Settings screen are percentages

**Changed**
- **Marketplace fee, Buy-back fee and Storage loss per month are typed and shown as percentages** (Admin → Platform → Settings), not basis points: `1` for 1%, `2.5` for 2.5%, `0.1` for 0.1%. Up to two decimals, 0 to 10%. The screen converts to whole basis points before saving, so the database columns (`marketplace_fee_bps`, `buyback_fee_bps`, `storage_loss_bps_per_month`), the server-side fee arithmetic and the ledger are unchanged and still integer-only. The review step reads "1% → 2.5%".
- The three fees now have a one-line explanation under them, and an entry outside 0–10% or with more than two decimals is refused on the form.
- Tests: percentage typing, the conversion both ways, and that saving sends basis points.

**Not changed**
- Who pays the marketplace fee (decided on 23 December 2026; see above).

## 19 December 2026 — Approved stock losses release cost basis

**Fixed (accounting)**
- **Approving a stock loss of an investor's produce now releases its cost basis** (migration `20261219140000`). `review_stock_loss()`, the second-admin approval that is now the only way a stock loss happens, removed the grams but left the cost of those grams on the books. Approve a 10 kg loss of an investor's 100 kg and they held 90 kg while the books still carried the cost of 100 kg, so the profit or loss on whatever they held or sold next was wrong by the cost of what was lost. Every other way grams leave a holding releases cost with them (a sale, a collection, the daily storage-loss job, `post_exceptional_loss()`); this was the one that did not. Losses of Luba's own stock have no cost basis and were never affected.
- **It also refuses to write off produce whose cost nobody knows.** The other paths do (`_release_lot_cost()`: "it would create a loss, and a tax deduction, from nothing"); approving a loss went straight through. Now the approval is refused, and the request stays pending with the investor's grams untouched, until the opening cost is recorded (Admin → Platform → Settings → Produce with no recorded cost) or the settings say it is not needed.
- Test `55_stock_loss_releases_cost` (12 checks): cost follows the grams, the amount released, a rejected request releases nothing, Luba's own stock releases nothing, an uncosted holding is refused and left untouched, and the same request can be approved once the cost is recorded.

**Not changed**
- Losses approved before this migration still carry the stale cost. The migration does not touch them, because releasing it moves a profit figure. RUNBOOK §7 has the query that finds them.

## 19 December 2026 — Account page and changing your phone number

**Added**
- **Account** (`/account`, from Home): the investor's name, email, phone number and verification status in one place, with links to verification and notification settings. The name is set by identity verification and matches their documents, and the email is how they sign in, so both are shown and not edited. Before this an investor had no page showing their own details at all.
- **Change the phone number, with no approval** (`update_my_phone()`, migration `20261219130000`). An investor who has lost a number, changed it or mistyped it could not correct it: the number was captured once during verification and nothing changed it afterwards, while every text message the platform sends went to it. It accepts the same forms as verification (0772…, +256…, another country's number with its code) and refuses a number already on another account. It also lets someone with no number add one. Only active investors can use it; a suspended or closed account cannot, because those are stopped on purpose, and a restricted one can, because its restrictions are about money. It does not touch payout destinations or Mobile Money deposits, and the screen says so.
- **The change is never silent.** A text goes to the OLD number and an email to the address on the account, saying the number was changed and to what, both masked (`phone_changed`, in `dispatch-notifications`). That message is how the real owner notices if someone else changed it. Texts still waiting to be sent to the old number go to the new one; texts already sent stay as they were. The change is in the Audit trail as the investor's own.
- Tests: `54_change_own_phone` (33 checks), the `phone_changed` message, and the Account page.

**Changed**
- The phone-number rules moved out of the verification page into `src/lib/phone.ts`, so verification and Account apply the same ones.
- Home's link at the bottom now says **Account**; notification settings are reached from there.

**Not done**
- Nothing proves the person owns the new number. That needs a one-time code sent to it, which needs an SMS provider verified end to end. Until then the alert to the old number and the email is the safeguard, and sign-in is by emailed code, so a phone number cannot be used to get into an account.

## 19 December 2026 — Audit trail

**Added**
- **Admin → People → Audit trail**, and an **Audit trail** section on the Auditor portal. Until now 49 tables wrote to `audit_log` through triggers (plus opening costs, consignment buy-outs, farmer prices and advance recoveries written directly) and admins and auditors were allowed to read it, but nothing displayed it. It lists every entry newest first: when, who (or "System" when no signed-in person was behind it, such as a scheduled job), what kind of change, and which table. Opening an entry shows the fields that changed as before and after, the reason given where there is one (settings changes, buy-outs), and the entry exactly as recorded. Filters: what changed, one record's id (with **History of this record** on any entry), the person who made it, and a date range in Kampala time. 50 at a time, with **Load older entries**, and **Download CSV** of what is on screen. It only reads: entries cannot be edited or removed from here, and the database blocks changes to them regardless.
- Migration `20261219120000`: indexes for "what did this person change?" and "what happened to this record?" (the only index was by table, so both would have read the whole table), and `list_audited_tables()` for the table filter. The list is read from the log, not the triggers, because some entries are business events written under a name that is not a table.
- Test `53_audit_trail_viewer`.

**Changed (narrows access)**
- **Auditors no longer see the history of enquiries.** `audit_log` copies whole rows, so it could show an auditor data they cannot read from the table itself. Checked against every audited table, the one that matters is `contact_enquiries` and `enquiry_replies`: the name, email, phone number and message of someone who wrote to Luba. The read policy now hides those two from auditors, in the database and not only on the screen. Admins see all of it. The other audited tables an auditor cannot read directly are operational (stocktakes, quality inspections, rejected stock, hub deactivations, farmer disbursements) or public configuration, which an auditor is meant to be able to follow.

**Not done**
- Coverage is not verified. The ledger, trades and price history are protected as append-only rather than audited, and notification records are not audited. Whether that is enough is a question for the auditor.
- No retention rule: the log grows with every change, and the viewer pages through it, so it stays usable, but the storage is not bounded.

## 19 December 2026 — Staff passwords

**Fixed (security)**
- **An admin no longer chooses a staff member's password.** Approving a staff invite used to ask the approving admin for an "initial password" and tell them to share it, so the admin who approved the account could sign in as that person for as long as the password stood. The second-admin rule protected who could be given a role, but not who could then use it. `provision-staff-account` now creates the account with a confirmed email and no password and **refuses** a password if one is sent (so an old browser tab is told why). The approval dialog asks for nothing and says the staff member signs in with a code sent to their email.

**Added**
- **Forgot password?** on the staff sign-in. It sends a reset link that returns to `/reset-password`, and says the same thing whether or not the address has an account, apart from a "you are asking too often" notice.
- **`/reset-password`**: where the emailed link lands. A valid link opens a short-lived session and a form; an expired or already-used link says so, with a way back to sign-in, instead of showing a form that cannot work.
- **Password** in the app bar for staff (`/account/password`): set a password of your own, or change it. The page says no admin can see or set it. Staff can always still sign in with an emailed code. Investors have no Password link because they sign in with a code.
- **Rules:** at least 12 characters (and at most 128), confirmed twice, and not your own email address. Length is the rule, with no demand for capitals or symbols. The project's own Supabase password settings still apply on top.
- **Other devices are signed out** after any password change, so a stolen session or an old password is not still in once the password has changed.

**Not done**
- Staff accounts created before this change still have a password their approving admin chose. The screen cannot show which have been changed. See RUNBOOK §7 for what to ask staff to do.
- Two-factor sign-in for staff, and "current password required to change it", are not built. Turn on **Secure password change** in the Supabase project (RUNBOOK §7).

## 19 December 2026 — A real 404, and turning price alerts off

**Added**
- **A "We can't find that page" screen** for an address that is not a screen. Until now every unknown address quietly redirected to Home, so a mistyped link looked like it had worked and a misspelt `/admin/…` address landed an admin on a different page without saying so. Signed-out visitors see it inside the public site; signed-in users see it inside the app, with the app bar. (The host still answers such addresses with a normal page, not an HTTP 404 status.)
- **Home → Notification settings** (`/notifications`): switches to turn the price alert off by text and by email. Each saves as it is clicked and shows what was saved. Migration `20261219110000` adds `notification_opt_outs` (one row per person, kind and channel turned off; no row means on, so every existing investor keeps getting alerts until they choose) and `set_notification_opt_out()`, which can only ever change the caller's own. It is enforced where the alert is queued: `_notify_price_published()` skips anyone who has turned that channel off, and turning a channel off also removes that person's alerts still waiting to be sent, so it applies now rather than at the next price. A message already handed to the provider cannot be recalled.
- Only price alerts can be turned off, and the screen says everything else (money, trades, offers, account, identity checks) cannot. The category list is a check constraint, so a transactional message cannot be added to it by accident. Test `52_notification_opt_outs` covers this, including that a deposit notice still reaches someone who turned price alerts off.

**Not done**
- Volume and cost are still the business's decision: one message per commodity per publication, to everyone who has not turned it off. The opt-out is the individual's remedy, not a batching or throttling rule.
- Alert messages carry no "turn this off" link. An SMS or email can only point people to the screen once they have signed in.

## 19 December 2026 — Opening costs

**Added**
- **Produce with no recorded cost**, at the bottom of Admin → Platform → Settings. It says how much produce investors hold with no cost on record (`get_cost_basis_status()`), what the current policy means for it in plain words, and lists each holding with **Record cost** (`get_uncosted_holdings()`, `set_opening_cost()`). Until now the only way to cost produce bought before cost basis existed was to call the function from SQL.
- Recording asks for the cost per kilogram, the date acquired (not in the future) and where the figure came from (a valuation, a purchase record or an agreement with the investor), shows the total the database will store (rounded half-up the same way), and costs **the whole quantity the investor holds** in one entry. A partial entry would drop the holding off the list while the rest of it still had no cost, so the screen does not offer one. It also replaces any zero-cost placeholder left by an earlier sale under the `provisional` policy.
- **Mark complete / Mark not complete** sets `opening_cost_recorded` through `update_platform_settings()` with a required reason. While it is not complete the daily storage-loss job leaves produce with no recorded cost alone, so this is how it is released once every holding is costed or the business has decided to leave the rest.
- What the produce actually cost, and which `cost_release_policy` to run at launch, remain business decisions. The screen records the answer; it does not decide it.

**Not changed**
- `set_opening_cost()` does not check that the grams it is given do not exceed what the investor holds, or that the holding has no cost already. The screen always sends the held quantity for a holding the database lists as uncosted, so it cannot over-record, but a direct call can.

## 19 December 2026 — Cancel a stock-loss request

**Added**
- **Your loss requests** on the hub page (`list_my_stock_loss_requests()`, migration `20261219100000`): the requests the signed-in person made at this hub, pending first, with the quantity, lot and reason. A pending one has **Cancel request** (`cancel_stock_loss_request()`, after a confirmation). A rejected one shows who rejected it and why. Before this a hub manager could not see their own requests at all, because the only list was for admins and auditors, so a rejection and its reason never reached the person who asked, and a request made by mistake could not be withdrawn.
- The new read returns only the caller's own requests (the filter is the session's id, not an argument), and nothing about anyone else's.
- Test `51_my_stock_loss_requests`: the requester sees theirs and nobody else's, another manager, an admin and an investor can neither see nor withdraw them, a withdrawn request cannot be approved and moves no stock, the decision and its reason reach the requester, and a decided request cannot be withdrawn. `cancel_stock_loss_request()` had no SQL test before.

**Changed**
- **Admin → Stock losses:** on a request you made yourself, the buttons were a disabled "Waiting for another admin" and a **Reject** that always failed ("a different admin must decide a stock loss you requested"). They are now the words "Waiting for another admin" and **Cancel request**. Other admins' requests still have Approve and Reject.

## 19 December 2026 — Edit a farmer

**Added**
- **Farmers** button on the hub page and **All farmers** on Admin → Farmers: a searchable list (by name, village or phone, typed as 0772… or 256772…) with an **Edit** form for name, village and district. Until now a farmer could be registered but never corrected, so a misspelt name or wrong village stayed on every delivery and payout.
- **The phone number is admin-only**, as `update_farmer()` already enforced, because payouts are sent to it. A hub manager sees the number but cannot change it, and the screen sends the stored number back so a save does not clear it (the function reads a missing number as "remove it"). An admin can change or clear it; the form warns to change it only once the farmer has confirmed the new one, and a number already belonging to another farmer is refused.
- A platform admin who opens a hub page gets the same edit rights as on Admin → Farmers.
- Test `50_update_farmer` covers who may edit what, which had no SQL test: own hub, another hub, an investor, the number rule in both directions, duplicates, bad input and the audit row.

## 19 December 2026 — Settings screen

**Added**
- **Admin → Platform → Settings.** Fees, trade, deposit and withdrawal limits, the quote lifetime and price window, the buy-back and marketplace terms, storage loss and the notification retry count can now be changed from the app. Until now they could only be changed in the database, and the only one with a screen was the referral bonus (which keeps its own screen). The on/off switches for buying, selling, Mobile Money deposits, withdrawals, buy-back and the marketplace are here too, so any of them can be paused without a developer.
- Changes are reviewed before they are saved: the screen lists each one as old → new, warns where a change matters (a switch turned off, storage charging started, the cost policy set to let produce through at zero cost), and will not save without a reason. Only the settings you changed are sent, through `update_platform_settings()`, so each is audited with who made it and why. Entries outside a limit are refused on the form before a round trip; smallest-above-largest is refused for deposits and withdrawals. A basis-point fee shows its percentage beside it.
- `opening_cost_recorded` is left out on purpose: it belongs with recording opening costs, not a form.
- Test `49_settings_screen_contract` pins the screen to the database: every setting it offers is accepted by `update_platform_settings()`, and each limit the form states is exactly where the database starts refusing. `settingsFields.test.ts` holds the same list, so adding a setting fails both until the screen is brought along.

**Changed**
- **Notification problems** moved from the Platform group to People, beside Enquiries. The Platform group would otherwise have had seven screens, and a test keeps each group to six so its tab row stays readable on a phone.
- RUNBOOK §5 no longer tells the operator to switch off storage charging with a raw `update`; it points to the Settings screen.

## 19 December 2026 — Mobile Money deposit screens

**Added**
- **Add money → Mobile Money.** The investor chooses MTN or Airtel, gives the number they will pay from and an amount inside the limits in platform settings, and gets a reference to quote, the amount and the time it is valid until (`initiate_momo_deposit`). A retry of the same click is the same deposit. A refusal from the database (one deposit at a time, deposits switched off) is shown on the form.
- **Your Mobile Money deposits** on Wallet: waiting and expired deposits, with **Cancel deposit** (`cancel_momo_deposit`). A deposit past its time reads as expired before the five-minute job marks it, matching how the database decides when a payment arrives.
- **Mobile Money not matched** under Admin → Deposits (`list_unmatched_deposits`, `resolve_unmatched_deposit`): the payer, the reason it did not match, and **Place** to credit an investor (searched by name, email or phone) or hold the money in suspense, with a required note. Admins cannot place money into their own wallet (the database refuses it and the screen shows why). The Deposits tab badge now counts open unmatched payments as well as bank proofs.
- `VITE_MOMO_DEPOSITS_ENABLED` (default off), optional `VITE_MOMO_PAYTO_NUMBER` and `VITE_MOMO_PAYTO_NAME`.

**Changed**
- **A correct payment that arrives after the deposit's time is credited** (migration `20261219090000`). `reconcile_momo_deposit()` used to send every late payment to the unmatched queue. A hosted checkout page can outlive our 60-minute window and a top-up has no price to go stale, so each slow payer would have become manual work. It now credits a payment that quotes a reference we issued, for exactly the amount asked, on a deposit that was neither paid nor cancelled. Everything else still goes to the queue: a different amount, a paid or cancelled deposit, an unknown reference, and a payment with no reference (the paying-number fallback still only considers a deposit that is waiting and in time). Test `24` now has 64 checks (was 52); the two that asserted "late goes to the queue" assert the opposite, and new ones cover a late wrong amount, a cancelled deposit, number-only matching and a repeated callback.

**Not done**
- The aggregator and the callback Edge Function that calls `reconcile_momo_deposit`. **Leave `VITE_MOMO_DEPOSITS_ENABLED` off until both are live**, or investors start deposits that nothing can match.
- A second admin approving placements, proving the investor controls the number, and the posting that clears suspense once a refund is sent (listed in migration `20261211242600`).

## 18 December 2026 — marketplace follow-ups

**Fixed**
- **A partial sale stranded the rest of the seller's produce.** When a buyer offered for part of a listing and the seller accepted, the listing became `sold` and only the offered kilograms moved. The unsold remainder stayed reserved against a listing that cancel and expiry both skip, so it was never released, although the screen said "Anything not sold stays yours". `accept_listing_offer()` now returns the remainder to the seller's available holdings in the same transaction (decision 8.5, 18 December 2026). Only that listing's remainder is released: a seller's other listings keep their reservations. Test `23` asserted the stranded state and now asserts the release.
- **Stock already stranded is released** by the same migration (`20261218130000`) through `_release_stranded_listing_remainders()`. It looks for sold listings whose accepted offer was smaller than the listing and that have no release movement of their own, releases up to the remainder (never more than the seller still has reserved, and says so in a notice if less), and writes a movement per listing so a second run does nothing. Check the result with the query in the runbook.
- **Receipts search matched every row for any word.** The amount comparison turned a text query into an empty string, which every amount contains. Words now match only the label, reference and memo; digits also match the amount.
- **Marketplace trades had no name on Receipts, Statement or Wallet.** The entry type was unknown to the screens, so the heading was blank and typing in the Receipts search box could throw. A trade now reads "Bought on the marketplace" or "Sold on the marketplace", from the sign of what moved in that investor's wallet. The Statement's stock lines name the two movement types as well.
- A listing with two offers on it appeared twice under **Your listings**, with a duplicate list key.
- **A listing with a second offer waiting went back on the market.** `withdraw_listing_offer` and `reject_listing_offer` set the listing to `active` whenever it was `offer_pending`, even when another buyer's offer on it was still pending, so the screen said "On the market" while the seller had an offer to answer. Both now go through `_relist_if_no_pending_offer()`, which sets `active` only when no pending offer is left, and take the listing's lock before the offer's (the order `make_listing_offer` and `cancel_listing` use) so an offer arriving at the same moment is not missed. Migration `20261218140000` also corrects listings already in the wrong state, once, through `_repair_listing_status_with_pending_offers()`; a second run does nothing. Test `48` (18 checks) fails against the old behaviour.
- **Take it down ignored database errors.** The button called `cancel_listing`, never looked at the answer and reloaded the whole page, so a refusal (for example, the seller had just accepted an offer) vanished. It now shows the refusal above the list and keeps the listing, locks while sending ("Taking it down…"), and on success reloads the market instead of the page.

**Added**
- **Withdraw offer** button under **Offers you have made**. The database function existed; no screen called it. A refusal (for example, the seller has just accepted) is shown above the list.
- **Messages for offers** (trigger `listing_offers_notify`, five templates). The seller is told of a new offer; the buyer of an acceptance (with the receipt reference and the split between price and Luba's fee), a refusal, or an offer that closed because the listing was sold, taken down or expired; the seller gets a sale confirmation with the same reference. A withdrawal sends nothing. **The `dispatch-notifications` Edge Function must be redeployed**, because the templates live in it.
- **Hub closure counts rejected stock awaiting an outcome** (`_hub_deactivation_blockers`, new row). A rejection takes the lot out of every balance, so the stock-balance check could not see it. Held pending dispute still counts; a final outcome for every kilogram clears it.
- The Marketplace screen now says why "Sell something" is missing when the investor has nothing available, and says on a listing why they cannot offer yet when they hold none of that commodity at that hub (with a link to buy from Luba). Neither changes the rule that a buyer must already hold the commodity at the hub.
- Tests `46` (28 checks) and `47`, template tests, and screen tests for withdrawing, the explanations, the duplicate listing and Receipts.

**Not done**
- No live two-account trade has been run; everything above is covered by the SQL and screen tests only.
- Salvage proceeds, who bears the loss on rejected outright-purchase stock, and rejections at the delivery desk remain open (section 3.1).

## 18 December 2026 — payables, quarantine decisions, rejected stock and the landing page

*These went in earlier on 18 December without an entry here; written up afterwards.*

**Fixed**
- **Admin → Money → Farmers showed an error and an empty list** ("Could not find the function public.list_hub_consignment_payables without parameters"). The screen asks for consignment payables across every hub with no argument, and the function required a hub id, so the call could not be resolved. `_hub_id` now defaults to null. A hub id still scopes to one hub for admins and that hub's managers; null means all hubs and is admin-only, so a hub manager cannot read another hub's payables by leaving the argument out (migration `20261218090000`, checks added to test `15`).
- **The landing page listed commodities that were switched off.** Any commodity flagged "show on website" appeared, including inactive ones with no price (Groundnuts and Rice were shown with dashes in the price table). `public_site_content()` now returns only commodities that are both flagged and active; switching one back on brings it back with no other change (migration `20261218120000`, test `27` updated).

**Added**
- **Quarantine decisions are shown.** `resolve_quarantine()` always recorded each release or rejection in the stock ledger, but nothing read it back, so a rejected quantity disappeared from the Quarantine screen without a trace. `list_quarantine_decisions()` returns one row per decision, newest first (default 50, at most 200), to admins and auditors for all hubs and to hub managers for their own. Admin → Quarantine has a **Recent decisions** list, and each lot card on the hub screen lists what was released or rejected, how much, when, by whom and why (migration `20261218100000`, test `44`).
- **Outcomes for rejected stock** (agreed 18 December, `docs/BUSINESS_DECISIONS.md` section 3.1). An admin records what became of stock rejected out of quarantine: returned to the farmer, held pending dispute, disposed of, or sold as lower-grade (salvage), each with a quantity and a note. One admin is enough. The record is append-only (`rejected_stock_dispositions`, no table access for clients); it does not touch the rejection already in the ledger, so rejections made before this migration are covered. What is outstanding is the rejected quantity less final outcomes, and "held pending dispute" does not reduce it. Nothing is posted to the money ledger: the farmer bears the loss on consignment stock, and rejected stock never entered what the farmer is owed. Functions: `list_rejected_stock()`, `list_rejected_dispositions()`, `record_rejected_disposition()` (platform admins only). Admin → Quarantine has **Rejected stock awaiting an outcome** (with a **Record outcome** button) and **Outcomes recorded** (migration `20261218110000`, test `45`). The hub-closure check for outstanding rejected stock came afterwards, in the marketplace entry above.

**Not done**
- Quantities rejected at the delivery desk (`stock_lots.rejected_grams`) never entered the ledger and are not tracked.
- Who bears the loss on rejected outright-purchase stock (assumed to be Luba, as owner), and what salvage proceeds are worth or who receives them. No money is recorded for a salvage sale.

## 17 December 2026 — contact page and enquiries

**Added**
- A real **Contact** page at `/contact`. It had been a scroll position on the landing page, with a banner and no way to send a message. It now shows the phone, WhatsApp, email and address saved under Admin → Website, and an enquiry form: topic (farmer or supplier, investor, bulk buyer, account help, other), name, email and/or phone, and a message. The bulk-buyer card's "Make an enquiry" opens it with that topic chosen. Header and footer are shared with the landing page (`components/SiteChrome.tsx`).
- **Admin → People → Enquiries.** Admins read each enquiry, answer it and close it. An **email** answer is queued in the notification outbox in the same transaction (the new `enquiry_reply` template), with the visitor's message quoted underneath. A **phone or WhatsApp** answer is recorded by the admin who gave it, because no SMS provider is wired and nothing can be sent from here. Every answer is kept, append-only, and shows under the enquiry with who gave it and how. The navigation badge counts enquiries nobody has answered.
- Migration `20261217120000_contact_enquiries` (test `42`, 60 checks): `contact_enquiries` and `enquiry_replies`; `submit_contact_enquiry()` (the only thing a visitor can call), `list_contact_enquiries()`, `count_new_contact_enquiries()`, `reply_to_contact_enquiry()`, `set_contact_enquiry_status()`. Nobody has table access: `anon` and `authenticated` have no privilege on either table. Enquiries and replies can never be deleted.
- **Staff are emailed when an enquiry arrives** (migration `20261217130000`, test `43`, template `enquiry_received`). The email goes to every active platform admin who has an email address, is queued in the same transaction as the enquiry, names the sender and topic, quotes the first 200 characters, and points to the Enquiries screen. It has no phone number or email address of the sender. Email only, even for an admin with a phone. Rejected, rate-limited and bot-trapped submissions send nothing. Only the first 20 enquiries in an hour send an alert, so a flood cannot send each admin 200 emails; the badge still counts every one.
- `notification_outbox` can now address an enquirer, who has no login: a new `enquiry_id` column and the "exactly one addressee" rule widened from two to three, the same move as farmers. A stuck reply names the person on Notification problems.

**Abuse limits** (in `submit_contact_enquiry()`; change them by writing a new migration)
- A hidden `website` field that a person never sees: anything that fills it is discarded and the sender is told it worked.
- Per source address 5 an hour (stored only as a SHA-256 hash, from `x-forwarded-for`, which a caller can forge, so this one is a speed bump), per email or phone 3 an hour, and 200 an hour in total. The total is a backstop: a determined flood can use it up and turn real visitors away for the rest of the hour. They are told to call or WhatsApp.

**Changed**
- `/contact` no longer renders the landing page. The landing page keeps its call-to-action band, and its "Talk to Luba" button now opens the Contact page.

**Not done**
- No automatic acknowledgement to the sender: it would let anyone make Luba send mail to an address they typed. No SMS to staff, since there is no SMS provider.
- The staff alert goes to all active platform admins; there is no per-admin switch to opt out.
- Nothing yet links "contact Luba support" in the restricted-account notice to the page.

## 16 December 2026 — internal helper grants, write-off dialogs and keep-alive

**Fixed**
- `_allocate_commercial_sale(uuid)` could be called by any `anon` or signed-in client through the Data API. It is `SECURITY DEFINER`, writes to `lot_movements` and checks nothing about the caller, so anyone holding the id of a fulfilled, unallocated sale could have triggered its stock allocation. It and two assert helpers (`_assert_transfer_actor`, `_staff_invite_assert_admin`) are now revoked from `public`, `anon` and `authenticated` (migration `20261215170100`). Every caller is itself `SECURITY DEFINER`, so nothing that worked stops working.
- New test `41_internal_function_grants` fails if any underscore-prefixed `SECURITY DEFINER` helper is executable by `anon` or `authenticated`, so the next one cannot be missed.
- The transfer write-off screen asked for its reason with `window.prompt`, against the convention in CLAUDE.md. It now uses `usePrompt()`, so the reason is required in the dialog and backing out does nothing (`TransferWriteOff.test.tsx`).

**Added**
- `.github/workflows/keep-alive.yml`: calls `public_price_board()` twice a day so the Supabase Free-plan project is not paused for inactivity, and fails (GitHub emails) if the project is unreachable. Needs the `SUPABASE_URL` and `SUPABASE_ANON_KEY` repository secrets. See runbook section 3a.

## 15 December 2026 — handover tidy-up and bulk-offer fix

**Fixed**
- Duplicate React keys on the hub overview.
- Dismissing a browser prompt no longer cancels or receives a transfer, approves a stocktake or revokes an invite.
- A sent notification whose record fails to save is no longer queued again.
- Staff provisioning reports an activation failure, and the screen shows the function's error message.
- The requester of a payout, disbursement or outright credit can no longer press Approve (migration `20261215090000`).
- The CI build now includes the code that needs Supabase.

- Bulk offers can be fulfilled only after acceptance, and an accepted offer can now actually be fulfilled (migration `20261215120000`, test `35`). The Fulfil button is disabled until then.

- Bulk offers: negotiated terms need the buyer's agreement before an admin can accept them, and a buyer can accept in the app (`20261215130000`, test `35`).
- Stock losses: requested by one person and approved by a different admin, with a new **Stock losses** screen under Money (`20261215130100`, test `36`). The hub dialog now sends a request. Signed-in users can no longer call `record_stock_loss()` directly.
- Stocktake approval refuses stock that arrived after the snapshot (`20261215130200`, test `37`, the first SQL test for stocktakes).
- Buy-back and listing expiry run every five minutes (`20261215130300`). The first run releases any reservations already past their deadline.

**Changed**
- Admin, hub and auditor screens load on demand.
- `FarmerPayouts`, `Reports` and `Hub` are split into smaller files.
- Outright credit is requested by picking a lot, not typing its ID.

**Added**
- **Agreement terms** admin screen (Platform group) to add, rename, reorder, retire and restore the dropdown options on the Receive delivery form. Hub managers pick payment, quality and delivery terms from those options; a credit payment option raises the credit request with the delivery.
- Tests for Withdrawals, Deposits, FarmerPayouts, Reports, hub transfers and the three Edge Functions.
- `docs/HANDOVER.md`.

**To deploy:** apply the migrations (the expiry job's first run will release any overdue reservations, so check the buy-back queue afterwards) (`Deploy` workflow or `db push`), then deploy
`dispatch-notifications` and `provision-staff-account` by hand.
