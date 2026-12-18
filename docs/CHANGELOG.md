# Changelog

## 18 December 2026 — marketplace follow-ups

**Fixed**
- **A partial sale stranded the rest of the seller's produce.** When a buyer offered for part of a listing and the seller accepted, the listing became `sold` and only the offered kilograms moved. The unsold remainder stayed reserved against a listing that cancel and expiry both skip, so it was never released, although the screen said "Anything not sold stays yours". `accept_listing_offer()` now returns the remainder to the seller's available holdings in the same transaction (decision 8.5, 18 December 2026). Only that listing's remainder is released: a seller's other listings keep their reservations. Test `23` asserted the stranded state and now asserts the release.
- **Stock already stranded is released** by the same migration (`20261218130000`) through `_release_stranded_listing_remainders()`. It looks for sold listings whose accepted offer was smaller than the listing and that have no release movement of their own, releases up to the remainder (never more than the seller still has reserved, and says so in a notice if less), and writes a movement per listing so a second run does nothing. Check the result with the query in the runbook.
- **Receipts search matched every row for any word.** The amount comparison turned a text query into an empty string, which every amount contains. Words now match only the label, reference and memo; digits also match the amount.
- **Marketplace trades had no name on Receipts, Statement or Wallet.** The entry type was unknown to the screens, so the heading was blank and typing in the Receipts search box could throw. A trade now reads "Bought on the marketplace" or "Sold on the marketplace", from the sign of what moved in that investor's wallet. The Statement's stock lines name the two movement types as well.
- A listing with two offers on it appeared twice under **Your listings**, with a duplicate list key.

**Added**
- **Withdraw offer** button under **Offers you have made**. The database function existed; no screen called it. A refusal (for example, the seller has just accepted) is shown above the list.
- **Messages for offers** (trigger `listing_offers_notify`, five templates). The seller is told of a new offer; the buyer of an acceptance (with the receipt reference and the split between price and Luba's fee), a refusal, or an offer that closed because the listing was sold, taken down or expired; the seller gets a sale confirmation with the same reference. A withdrawal sends nothing. **The `dispatch-notifications` Edge Function must be redeployed**, because the templates live in it.
- **Hub closure counts rejected stock awaiting an outcome** (`_hub_deactivation_blockers`, new row). A rejection takes the lot out of every balance, so the stock-balance check could not see it. Held pending dispute still counts; a final outcome for every kilogram clears it.
- The Marketplace screen now says why "Sell something" is missing when the investor has nothing available, and says on a listing why they cannot offer yet when they hold none of that commodity at that hub (with a link to buy from Luba). Neither changes the rule that a buyer must already hold the commodity at the hub.
- Tests `46` (28 checks) and `47`, template tests, and screen tests for withdrawing, the explanations, the duplicate listing and Receipts.

**Not done**
- No live two-account trade has been run; everything above is covered by the SQL and screen tests only.
- Withdrawing or declining an offer puts the listing back to `active` even if another offer on it is still pending (the status is then wrong until that offer is answered or the listing ends). Not changed here.
- `cancel_listing` still reloads the page and ignores an error from the database.
- Salvage proceeds, who bears the loss on rejected outright-purchase stock, and rejections at the delivery desk remain open (section 3.1).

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
