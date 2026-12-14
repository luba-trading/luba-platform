# Migration names

Filenames are `YYYYMMDDHHMMSS_name.sql`, and the order Supabase applies them is
filename order — so the timestamp is also the dependency order. A migration may
only use an object an earlier one created.

## The convention this project actually uses

Timestamps are **Kampala wall-clock time** and step by **one minute per
migration** within a working session, not by real elapsed seconds:

```
20261211 0900  withdrawal_account_type
20261211 0901  prices_and_withdrawals
20261211 1200  stock_lots
20261211 1500  hub_screens
20261211 1800  collections
...
20261211 2400  payout_destinations
20261211 2401  notifications
```

That is the established pattern, and it is what production has recorded. Keep
using it: one day's work advances the minute, a new day advances the date.

Take the last migration of the day and add a minute:

```powershell
Get-Date -Format yyyyMMdd            # 20261211
# then continue from the last version, one minute per file:
# 20261211240200, 20261211240300, 20261211240400 ...
```

Never reuse a minute that another migration already occupies.

## Renaming an applied migration

`supabase/migrations` files are the *plan*; `supabase_migrations.schema_migrations`
on each project is the *record* of what ran. They are matched by **version number
only**, so renaming a file that a project has already applied makes the CLI see a
version it does not know, apply the renamed file again, and leave the old version
recorded forever.

So a rename is allowed, but it is a three-step operation, not a `git mv`:

1. Make sure the file is **safe to re-run** — `create or replace function`,
   `create ... if not exists`, or guarded DDL. A migration that inserts seed rows
   or creates a plain table is not.
2. Clear the old record on every deployed project:
   `supabase migration repair --status reverted <old version> --linked`
3. `supabase db push` re-applies it under the new version.

Do this while the project is young and the file is a function definition. After
launch, leave the versions alone: correctness of the history matters more than
the label.

## The 12 December labels have been moved

Four migrations carried 12 December labels although the work was done on 11
December. They now sit in the 11 December sequence, right after
`20261211240100_notifications`:

| Was | Now |
|---|---|
| `20261212090100_price_window_check` | `20261211240200_price_window_check` |
| `20261212093000_storage_charge_types` | `20261211240300_storage_charge_types` |
| `20261212100000_storage_loss_cost_basis` | `20261211240400_storage_loss_cost_basis` |
| `20261212110000_schedules` | `20261211240500_schedules` |

At the time of that move every migration was dated 10 or 11 December, and one day's work advances the
minute: `2400` → `2401` → `2402` → `2403` → `2404` → `2405`.

### Production needs one repair, because it applied 20261212090100

Only `20261212090100_price_window_check` was already applied on production; the
other three were pending. Renaming it means production knows a version that no
longer exists in the repo, so clear that record once:

```powershell
supabase migration repair --status reverted 20261212090100 --linked
supabase migration list --remote
```

Then `supabase db push` applies the four versions in the new order. That
re-runs `20261211240200_price_window_check` on production, which is harmless:
the file contains only `create or replace function check_price_publication(...)`
and one `revoke`, so re-applying it changes nothing.

```powershell
supabase db push     # 20261211240200 .. 20261211240500
```

Nothing else in the history moves, so no other repair is needed.

## Adding the next migration

```powershell
Get-Date -Format yyyyMMddHHmmss                # e.g. 20261212193000
# create supabase/migrations/20261212193000_what_it_does.sql
npx --yes supabase@2.114.0 migration list      # Local column only
python supabase/tests/run.py                   # must stay green
```

And check the order, not just the name:

```bash
ls supabase/migrations | tail -5
```

## Rules

1. One concern per migration, and never edit one that has been applied anywhere —
   write the next one. (This is why the storage-charge enum lives in its own
   migration, as `withdrawal_account_type` already did.)
2. Generate the timestamp; give same-minute migrations distinct seconds.
3. Never rename an applied migration. Never renumber to make a label look nicer.
4. Add a test file (`supabase/tests/NN_*.sql`) for anything that moves money or
   stock, and run `python supabase/tests/run.py` before pushing.
