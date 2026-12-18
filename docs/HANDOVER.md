# Luba Platform — Developer handover

For whoever takes over the code. Running the platform is covered in [RUNBOOK.md](RUNBOOK.md),
business rules in [BUSINESS_DECISIONS.md](BUSINESS_DECISIONS.md), recent changes in [CHANGELOG.md](CHANGELOG.md),
known gaps in [../ANALYSIS.md](../ANALYSIS.md), and the non-negotiable
architecture rules in [../CLAUDE.md](../CLAUDE.md). Written 15 December 2026.

## Where things are

| Path | What is there |
| --- | --- |
| `src/app/` | Routes (`App.tsx`), app shell, `LazyPage.tsx` |
| `src/pages/` | Investor, farmer and public screens |
| `src/pages/admin/` | Admin screens. `farmer-payouts/` holds that screen's dialogs; `reports/` has one file per report |
| `src/pages/hub/` | Hub screen. `parts/` holds the transfers list and request dialogs |
| `src/components/` | Shared pieces, including `usePrompt.tsx` and `SiteChrome.tsx` (the public header, footer and colours used by the landing and contact pages) |
| `src/auth/`, `src/lib/` | Sign-in state; Supabase client, types, formatting |
| `src/demo/` | Fixture data for `npm run demo` |
| `supabase/migrations/` | Every schema change, applied in filename order |
| `supabase/functions/` | Edge Functions; their tests are in `_tests/` |
| `supabase/tests/` | SQL tests for money, stock and permission rules |

## Conventions

- Admin, hub and auditor screens load on demand. Add new staff screens to `App.tsx` with `lazy()`;
  the route helpers wrap them in `LazyPage`, which offers a reload if the download fails.
- Use `usePrompt()` to ask for a value or a confirmation. Do not use `window.prompt`: dismissing it
  has previously let the action go ahead. The two write-off prompts in `TransferWriteOff.tsx`
  still use it and do handle dismissal.
- Separation of duties is enforced in the database. The screen also disables Approve for the
  requester on withdrawals, farmer payouts, disbursements and outright credit.
- An Edge Function's error text is in the response (`error.context`), not in `data`.

## Testing

```powershell
npm run lint
npm test                              # screens and Edge Functions; Supabase is faked
npm run build                         # needs the VITE_ variables, see below
npm run demo:check
pip install pgserver
python supabase/tests/run.py          # database rules on a throwaway PostgreSQL
```

Without `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` the build still succeeds but leaves out
most of the app, so its size figures mean nothing. CI sets placeholders.

## Deploying

- **Migrations:** the manual `Deploy` workflow in GitHub Actions (choose the environment, type
  `apply`), or `db push` as in the runbook.
- **Edge Functions:** not covered by that workflow. Deploy each one by hand (runbook, section 1).
- **Keep-alive:** `keep-alive.yml` pings the Free-plan Supabase project twice a day so it is not paused. It needs the `SUPABASE_URL` and `SUPABASE_ANON_KEY` repository secrets (runbook, section 3a).

## What the tests do not cover

No component test imports these screen files directly (some may be exercised through a parent):

- `Dashboard.tsx`
- `FarmerAccount.tsx`
- `Market.tsx`
- `Portfolio.tsx`
- `PriceBoard.tsx`
- `Receipts.tsx`
- `Referrals.tsx`
- `SignIn.tsx`
- `Statement.tsx`
- `admin/AgreementTerms.tsx`
- `admin/BulkOffers.tsx`
- `admin/Collections.tsx`
- `admin/CommercialSales.tsx`
- `admin/Overview.tsx`
- `admin/Prices.tsx`
- `admin/PricingRules.tsx`
- `admin/ProofDialog.tsx`
- `admin/Quarantine.tsx`
- `admin/Referrals.tsx`
- `admin/RoleRequests.tsx`
- `admin/TransferWriteOff.tsx`
- `admin/Transfers.tsx`
- `admin/Users.tsx`
- `admin/Website.tsx`
- `admin/adminGroups.tsx`
- `hub/FarmerPriceDialog.tsx`
- `hub/QualityLossDialog.tsx`
- `hub/ReceiveDialog.tsx`
- `hub/RegisterFarmerDialog.tsx`
- `hub/ReleaseDialog.tsx`
- `hub/StocktakePanel.tsx`

Where a screen is tested, check what the test does. For example, the Reports tests cover loading
and errors but not figures or CSV downloads, and the payout tests do not cover buy-outs, advances
or adjustments. The outright-credit lot list, stocktake dialogs and invite revocation have no
screen tests. No SMS, email or payment provider is exercised.

## Worth doing next

- Negotiating an offer that is already accepted fails on a database constraint; decide whether that should be allowed.
- Component tests for the screens above, money and permissions first.
- Admin buy-back quote form (`admin/Buyback.tsx`): it never checks the “Pay within, days” field, so an empty or zero value is sent to `quote_buyback`; and it computes a reason for every refusal but shows only a red field, so the admin is not told why Send is off. Both are pinned by `it.fails` tests in `Buyback.test.tsx`; turn them into ordinary tests when fixed.
- Investor bulk offer form (`BulkOffers.tsx`): `submit` makes a new request id on every call, so a retry after a lost reply is recorded as a second offer. The other money dialogs keep one id per form. Pinned by an `it.fails` test in `BulkOffers.test.tsx`; turn it into an ordinary test when fixed.
- A dialog for the write-off prompts, for consistency.
- Marketplace: `withdraw_listing_offer` and `reject_listing_offer` put the listing back to `active` even when another offer on it is still pending, so the "An offer is in" marker can be wrong until that offer is answered. `cancel_listing` on the screen ignores a database error and reloads the page. No live two-account trade has been run; the SQL and screen tests are the only evidence it works end to end.
- `claim_notifications` re-claims a row stuck in `sending` without checking the attempt limit.
