# Changelog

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
