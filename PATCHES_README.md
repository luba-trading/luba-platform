# Luba patches — what to apply, in order

> **Historical.** Instructions for an early set of patches, kept for reference. Do not apply them again. Current guidance is in [docs/HANDOVER.md](docs/HANDOVER.md).

You already have the storage-loss / cost-basis / scheduling work. Two patches remain
and they stack on what you have:

| # | File | What it adds | Touches |
|---|------|--------------|---------|
| 1 | `0002-collection-trade-notifications.patch` | Collection + trade SMS/email, receipt references, `get_my_receipts()` | 1 migration, 1 test file, README, templates |
| 2 | `0003-portfolio-receipts-ui.patch` | Portfolio screen, Receipts screen, trade confirmation card, demo mode | front end only, no database changes |
| 3 | `0004-platform-settings-lockdown.patch` | Closes a hole where any investor could zero the trade fee; settings now change only through one audited function | 1 migration, 1 test file, Receipts copy button |

Apply them **in that order**. Verified: a clean checkout of `f1e5694` takes both with
`git apply`, then `tsc`, `eslint` and `supabase/tests` (233 checks) are green.

```powershell
git am --abort                              # clear the stale rebase dir first (see below)
git apply --ignore-whitespace "$HOME\Downloads\0002-collection-trade-notifications.patch"
git apply --ignore-whitespace "$HOME\Downloads\0003-portfolio-receipts-ui.patch"
git apply --ignore-whitespace "$HOME\Downloads\0004-platform-settings-lockdown.patch"
git add -A
git commit -m "Collection and trade notifications; portfolio and receipts screens"
npm install                                 # 0003 adds playwright as a dev dependency
supabase db push                            # runs 20261211240500, ...240600, ...240700
```

`git apply`, not `git am`: these are plain diffs against the tree you have, not a
commit series, because the base commits do not exist in your repository.

---

## 1. Clear the leftover `git am` state

`fatal: previous rebase directory .git/rebase-apply still exists` is a lock left
behind by the earlier `git am` that failed on `README.md`. Nothing from it was
applied.

```powershell
git am --abort
git status                       # expect a clean tree
```

If `--abort` says there is nothing to abort, the directory is an empty shell:

```powershell
Remove-Item -Recurse -Force .git\rebase-apply
```

Only after `git status` shows no half-applied changes.

## 2. Look at the screens before you deploy

```powershell
npm run demo          # http://localhost:5173 on fixture data — no keys, no database
npm run demo:check    # headless check that every screen renders real numbers
```

`demo:check` needs a browser once: `npx playwright install chromium`.

This exists because I could not see the app any other way, and reviewing it blind
would have been guesswork. The swap is done in `vite.demo.config.ts` at resolve
time, so `npm run build` cannot contain fixture data — verified by grepping the
built bundle.

---

# What 0003 adds

**Portfolio** — what you hold, what it cost, what it is worth today, and the gain
both on paper and already banked. Per commodity: cost per kg paid versus price per
kg today, storage charged, quarantine.

The part worth reading closely is the **"Cost not recorded"** state. Stock bought
before cost basis existed has a cost basis of zero. Dividing by it would print a
meaningless percentage, and showing "+UGX 14,400" beside it would invent a profit
that was never earned. The screen says so plainly, in the row and in a warning
above. If you would rather backfill cost for those holdings, that is a business
decision — it needs a rule for what the cost was, not a UI flag.

**Receipts** — one line per money movement, newest first, each with the
`LB-YYMMDD-NNNNNN` reference derived from the ledger entry. Searchable by
reference, amount or description. Money in and money out are totalled separately.

**Trade confirmation** — after a buy or sell, the dialog shows quantity, price,
fee, net, and the reference. It calls `receipt_ref` on the entry id that
`execute_trade_quote` returns, so the reference on screen is the same one the SMS
carries. An earlier version guessed by picking the newest matching receipt; that
was unnecessary and could have been wrong for two trades in the same second.

**Demo mode** — the whole app on fixtures, plus `demo:check`.

---

# The security problem 0004 fixes

Worth knowing what was wrong, because it was live:

```sql
-- as any signed-in investor, no admin role, KYC irrelevant
update platform_settings set trade_fee_ugx = 0;
```

That committed. Row-level security is evaluated per **row**, so a policy that
admits an admin admits every granted column of that row for everyone the policy
passes — and `authenticated` held a full UPDATE grant. The `updated_by` trigger
looked like column-level protection; it only rewrites two columns. I confirmed it
against the local database before writing the fix: `is_admin()` returned false and
the update still went through.

The same shape applies elsewhere, so I checked the other settings-like writes:
withdrawal limits and the destination cooldown were read through this table and
written through it too, so all of them were equally exposed.

Now: `authenticated` has no UPDATE on the table at all, and
`update_platform_settings({"trade_fee_ugx": 2000}, 'reason')` is the only way in.
It checks the role, refuses unknown keys (a typo fails loudly instead of silently
changing nothing), casts values by the column's real type, records the actor, and
carries the reason onto the audit row.

`10_platform_settings.sql` has 20 checks including the original attack. I put the
grant back to confirm the file fails — it does.

**Note this is a partial answer to the security pass.** Role grants
(`user_roles`) are still written directly by admins, with no maker-checker. That is
the next piece, and it is a bigger design question than it looks: the second
approver needs to be a *different* person, which means a pending-change table, not
a policy.

---

# Still open

- **PDF statement.** Everything it needs now exists. The Receipts screen is the on-screen version.
- **Backfill cost basis** for holdings bought before the ledger existed (needs a business rule, not code).
- **Storage loss rate and who bears loss** — must be agreed and in the consignment agreement before launch.
- **Payee model** for `farmer_payable` — unblocks farmer cashout.
- **Security pass**: role grants behind an RPC with maker-checker, `platform_settings` column-guarded.
- **Reports**: transaction/revenue summary, per-hub stock movement, KYC audit trail, regulator export.
