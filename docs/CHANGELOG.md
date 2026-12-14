# Changelog

## 15 December 2026 — handover tidy-up

**Fixed**
- Duplicate React keys on the hub overview.
- Dismissing a browser prompt no longer cancels or receives a transfer, approves a stocktake or revokes an invite.
- A sent notification whose record fails to save is no longer queued again.
- Staff provisioning reports an activation failure, and the screen shows the function's error message.
- The requester of a payout, disbursement or outright credit can no longer press Approve (migration `20261215090000`).
- The CI build now includes the code that needs Supabase.

**Changed**
- Admin, hub and auditor screens load on demand.
- `FarmerPayouts`, `Reports` and `Hub` are split into smaller files.
- Outright credit is requested by picking a lot, not typing its ID.

**Added**
- Tests for Withdrawals, Deposits, FarmerPayouts, Reports, hub transfers and the three Edge Functions.
- `docs/HANDOVER.md`.

**To deploy:** apply the migration (`Deploy` workflow or `db push`), then deploy
`dispatch-notifications` and `provision-staff-account` by hand.
