# Luba Platform — Runbook

Operational steps that are not obvious from the code. Written for whoever
runs the platform, not for whoever built it. Update this file whenever a job,
secret or manual step changes.

---

## 1. Deploying a change

```powershell
npx --yes supabase@2.114.0 db push                     # migrations
npx --yes supabase@2.114.0 functions deploy dispatch-notifications
npx --yes supabase@2.114.0 functions deploy check-price-windows
npx --yes supabase@2.114.0 functions deploy provision-staff-account
```

If the project has migrations recorded under older version numbers (it does —
see [MIGRATION_NAMES.md](MIGRATION_NAMES.md)), repair the history before pushing:

```powershell
supabase migration list --remote      # check Local == Remote on every row
supabase migration repair --status applied <version> --linked
```

Apply migrations to a branch database first; the SQL test suite runs on a
throwaway PostgreSQL, which does not catch Supabase-specific behaviour.

```powershell
python supabase/tests/run.py        # all files
python supabase/tests/run.py 07     # one file
```

---

## 2. Secrets (Edge Functions)

```powershell
# Email — required. Resend is the default provider.
npx --yes supabase@2.114.0 secrets set RESEND_API_KEY=re_... LUBA_EMAIL_FROM="Luba <no-reply@lubacommoditytrading.com>"

# Email through your own webhook instead (leave EMAIL_PROVIDER unset for Resend)
npx --yes supabase@2.114.0 secrets set EMAIL_PROVIDER=webhook EMAIL_WEBHOOK_URL=https://... EMAIL_WEBHOOK_TOKEN=...

# SMS — only once an aggregator is chosen. Until then SMS rows stay queued.
npx --yes supabase@2.114.0 secrets set SMS_PROVIDER=webhook SMS_WEBHOOK_URL=https://... SMS_WEBHOOK_TOKEN=...
```

The sender domain must be verified (SPF/DKIM) before mail lands in inboxes.
The sign-in code is sent by Supabase Auth, not by this function: also set
**Authentication → Emails** to the branded template and custom SMTP, or
investors will get the default Supabase sender.

---

## 3. Scheduled work

Migration `20261211240500_schedules.sql` creates four jobs (times are UTC;
Kampala is UTC+3 all year):

| Job | When | What it does |
|---|---|---|
| `luba-price-window-alert` | every 5 min | Queues an alert to admins when a 09:00 / 21:00 price window closes with an unpriced commodity |
| `luba-storage-loss` | 21:10 UTC (00:10 Kampala) | Posts the day's normal storage loss per hub and commodity |
| `luba-storage-charges` | 21:30 UTC | Bills storage charges for the month that just ended, once |
| `luba-dispatch-notifications` | every minute | Calls the `dispatch-notifications` Edge Function over HTTP |

The first three are pure SQL and need no secrets. The dispatcher needs two
Vault secrets so the service-role key is not written into the migration:

```sql
select vault.create_secret('https://<project>.supabase.co', 'luba_project_url');
select vault.create_secret('<service-role-key>', 'luba_service_role_key');
select public.schedule_notification_dispatch();   -- creates the job
```

Check what is scheduled and whether it has been running:

```sql
select jobid, jobname, schedule, active from cron.job order by jobname;
select jobname, status, return_message, start_time
  from cron.job_run_details order by start_time desc limit 20;
```

The migration prints a notice during `db push` saying which jobs it created.

### 3a. Keeping the Free-plan project awake

Supabase pauses a Free-plan project that gets too little database activity over
a week. The pg_cron jobs above run inside the database and are not a reliable
way to prevent that, so `.github/workflows/keep-alive.yml` sends a real request
from outside twice a day (05:17 and 17:17 UTC). It calls the read-only
`public_price_board()` with the anon key and fails if the answer is not HTTP 200
and a JSON array.

- **Setup, once:** add repository secrets `SUPABASE_URL` (`https://<project-ref>.supabase.co`)
  and `SUPABASE_ANON_KEY`. Then run it once by hand from the Actions tab (**Keep alive → Run workflow**) and confirm it is green.
- **If it goes red:** the project is probably paused or the keys changed. Open the
  Supabase dashboard and press **Resume project** (a paused project can be
  restored for a limited time, so do not leave it). Then re-run the workflow.
- **If GitHub disables it:** scheduled workflows stop after 60 days without
  repository activity in a public repository. Re-enable it from the Actions tab.
- **Limits:** this lowers the risk of a pause; it is not a guarantee. Move the
  project to the Pro plan before real investor money is held. Pro projects are
  never paused and have daily backups, which the ledgers need. Remove the workflow
  then, or leave it as a cheap uptime check.

---

## 4. Daily checks (5 minutes)

```sql
-- Anything stuck or given up on
select * from public.notification_outbox_problems;

-- Loss posted for each hub and commodity yesterday?
select hub_id, commodity_id, loss_date, bps, lost_grams, cost_released_ugx, status
from public.storage_loss_postings
order by loss_date desc, hub_id limit 20;

-- Money in the clearing accounts should match the MoMo / bank statements
select a.name, public._account_balance(a.id)
from public.money_accounts a
where a.account_type in ('momo_clearing', 'bank_clearing', 'suspense');
```

Open **Admin → People → Enquiries**: the badge is the number of contact-page messages nobody has
answered. Each new enquiry also emails every active platform admin who has an email address (template
`enquiry_received`; only the first 20 in an hour, so the badge, not the inbox, is the full count). If
admins say they are not getting these, check that their profile has an email and is active, and look
at `select * from notification_outbox where template = 'enquiry_received' order by created_at desc limit 20;`
(the same email provider as every other message, section 2). An email answer is only delivered once the email provider is set up (section 2); until
then it is saved on the enquiry and sits in the queue, visible under Notification problems.

`notification_outbox_problems` is a view; a healthy platform returns no rows.
A `failed` row keeps its error text in `last_error` (provider response, or
"SMS provider not configured").

A row reading **"Delivered, but not recorded"** was sent: do not re-queue it. It means the
send worked and saving that fact failed. Check the function log for the database error.

---

## 5. Storage loss: rules of engagement

Rates live on `commodities` (per commodity, falling back to
`platform_settings`):

```sql
-- 0.15% of weight per month for maize
update public.commodities set storage_loss_bps_per_month = 15 where code = 'MAIZE';

-- UGX 200 per kg per month, charged monthly in arrears
update public.commodities set storage_charge_ugx_per_kg_month = 200 where code = 'MAIZE';
```

The platform-wide settings (fees, limits, the on/off switches for buying, selling,
deposits, withdrawals, buy-back and the marketplace, and storage charging) are changed
from **Admin → Platform → Settings**, not by SQL. Every change asks for a reason and is
recorded with who made it. To stop charging for storage (loss still applies), turn off
**Storage loss charged** there. To pause something in an emergency, switch off the
matching **open** setting: it stops new activity at once and leaves anything in flight
alone.

- **Normal loss** is posted automatically, daily, pro rata across every owner
  of the physical lot (Luba, farmer consignment and investors alike).
- **Exceptional loss** (theft, fire, water, unexplained shortage) is never
  automatic. A hub manager or admin requests it with a reason, and a different
  admin approves it (stock loss requests).
- **Never correct a loss by deleting it.** `lot_movements` is append-only.
- Each lot keeps at least 1 kg per owner, so a loss run can never zero a lot
  out from rounding.
- Manual backfill after downtime:

  ```sql
  select public.post_daily_storage_loss(date '2026-12-08');
  ```

---

## 6. Cost basis and portfolio

`lot_costs` records what each purchase cost; `lot_cost_movements` records cost
leaving (sale, collection, loss). `lot_cost_balances` is the remainder, derived,
never stored. Investors see `get_investor_portfolio()`, which reports
`market_value_ugx`, `unrealised_pnl_ugx` and `realised_pnl_ugx` separately —
unrealised gains are never withdrawable cash, and the UI must not present them
as such.

If a trade ever fails with "No cost basis for N g", it means grams moved
without a costed purchase behind them: check whether stock entered that lot
before this migration (there is no opening cost basis for holdings bought
before it — see §7).

---

## 7. Known gaps

- **Holdings from before cost basis existed.** `platform_settings.cost_release_policy`
  decides what happens when grams leave a holding with no recorded cost: `strict`
  (the default) refuses the sale, collection or loss; `provisional` lets it
  through at zero cost and reports it, which makes a sale look like pure profit.
  Find those holdings and record what they actually cost under **Admin → Platform →
  Settings → Produce with no recorded cost** (`get_uncosted_holdings()`,
  `get_cost_basis_status()` and `set_opening_cost()`; admin only, audited, and each
  entry must say where the figure came from). It costs a whole holding at a time,
  and **Mark complete** there sets `opening_cost_recorded`, which lets the daily
  storage-loss job write down produce that now has a cost. What they cost, and
  which policy to run at launch, is still a decision for the business.
- **No generated PDF statement.** The Statement screen is a printable page: use
  the browser's Save as PDF.
- **Nothing has been delivered by a live provider.** Email needs `RESEND_API_KEY`
  and `LUBA_EMAIL_FROM` (or the webhook equivalents). SMS sends nothing until an
  aggregator is chosen and `SMS_PROVIDER` and its secrets are set. Price
  notifications to investors are queued when a price is published, but none has
  been delivered through a live provider. Investors can switch the price text and email
  off themselves (Home → Notification settings); nothing else they are sent can be switched off.
- **No Mobile Money integration.** `reconcile_momo_deposit` exists for a callback
  to call, but there is no aggregator and no callback function. The investor screens
  are built and hidden: set `VITE_MOMO_DEPOSITS_ENABLED=true` only after both are live,
  or investors would start deposits that nothing can match. Deposits are bank
  transfers with proof, and payouts are recorded by hand after the money is sent.
  Once the callback runs, payments that match no deposit appear under Admin → Deposits →
  **Mobile Money not matched**; place each one the same day (credit the investor it
  belongs to, or hold it in suspense until refunded).
- **Agreement terms are managed under Admin → Platform → Agreement terms.** Hub managers pick
  payment, quality and delivery terms from dropdowns on the Receive delivery form. Admins add,
  rename, reorder, retire and restore the options on that screen (it calls
  `save_agreement_term_option()` and `set_agreement_term_option_active()`). A payment option
  decides what the delivery does (a credit option raises the credit request itself), so what a
  payment option does cannot be edited: retire it and add a new one. Options are never deleted,
  and "Other (specify)" cannot be retired so a delivery is never blocked.
- **Payment terms are required for every new delivery.** If the options cannot load or none apply, receiving is blocked until the issue is resolved. Deploy the updated frontend before applying `20261215150000_require_delivery_payment_terms`, and verify both arrangements on staging. Older clients that omit payment terms cannot record new deliveries after the migration; existing lots are not changed.
- **Hub closure:** Admin → Platform → Hubs → Manage closure. One admin requests with a reason; a different admin approves only after all reported blockers are resolved. The database rechecks during approval. Checks cover stock (including reserved, quarantined and in transit), open transfers, collections, stocktakes, stock losses, buy-backs, listings, bulk offers, commercial sales, staff invites, farmer payouts, credit/disbursement requests, obligations and non-zero payable accounts of farmers registered at or who have delivered to the hub. Farmer balances are global, so debt arising at another hub also blocks closure. A requester can cancel; another admin can reject with a reason. An admin may reactivate an inactive hub. Records are not deleted. Before production, test on a populated Supabase staging branch and examine external/manual commitments not represented by these tables; the software cannot check those. Apply migration `20261215160000` before deploying the new frontend; older clients can no longer directly change hub active status.
- **Notification problems:** Admin → Platform → Notification problems shows failed notifications, pending retries and claims stuck over 10 minutes (up to 100; the full dispatch report is under Reports → Notifications). Refresh manually; this is not an alert or proof that providers and cron are healthy. `claim_notifications` parks exhausted pending/stale attempts as failed. A stale claim has an unknown delivery outcome: check provider records and the provider reference before any manual intervention. Retries can duplicate a message if a provider accepted it before a worker crashed or failed to record success; there is no resend button. Investigate provider configuration and pg_cron/Edge Function logs as well as the queue.
- **Contact enquiries:** the public form calls `submit_contact_enquiry()`, which limits a source
  address to 5 an hour, one email or phone to 3, and the whole platform to 200 (the values are in the
  function; change them with a new migration). The source address comes from the `x-forwarded-for`
  header and is stored only as a hash; a caller can forge that header, so treat the per-address limit as
  a speed bump (the per-email/phone and total limits do not depend on it). If the form reports "we are receiving a lot of messages" to
  everybody, the 200 an hour total has been used: look at `select created_at, topic, left(message, 60)
  from contact_enquiries order by created_at desc limit 50;` and close the spam from the Enquiries
  screen. Enquiries and replies cannot be deleted; closing is the way to clear them. They hold names,
  emails, phone numbers and what people wrote, and the audit log keeps a copy: there is no retention or
  erasure process yet (BUSINESS_DECISIONS section 14, item 16). Answers by phone or WhatsApp are
  records only: nothing is sent from the platform.
- Rate limits on sign-in are a Supabase Auth setting
  (Authentication → Rate Limits), not repo code.

- **Rejected stock outcomes:** Admin → Quarantine → "Rejected stock awaiting an outcome". Rejecting quarantined stock takes it out of the hub's records; an admin then records what became of it (returned to farmer, held pending dispute, disposed of, sold as lower-grade). One admin is enough. Held pending dispute stays on the list until a final outcome is recorded. Nothing is posted to the money ledger; for consignment stock the farmer bears the loss. Apply migration `20261218110000` before deploying the new frontend. A hub with rejected stock still awaiting an outcome shows it as a closure blocker (migration `20261218130000`).
- **Marketplace partial sales and offer messages (migration `20261218130000`).** Deploy in this order: the `dispatch-notifications` Edge Function first (the new `market_*` templates live in it; the workflow does not deploy functions), then the migration, then the frontend. If the migration goes first, messages for offers are queued, fail as an unknown template and show under Notification problems until the function is deployed; they retry. The migration releases produce that earlier partial sales left reserved, and prints a notice for any listing where the seller no longer had enough reserved to release. To see what it did, and to check for anything left over:

  ```sql
  -- Released by the migration: one movement per stranded listing
  select reference as listing_id, owner_id, sum(grams) as grams_returned, min(created_at) as at
  from public.lot_movements
  where note = 'Earlier partial sale; unsold produce returned to the seller' and state = 'available'
  group by reference, owner_id order by at;

  -- Anything still stranded (expect no rows)
  select l.id, l.grams - o.grams as unsold_grams
  from public.marketplace_listings l
  join public.listing_offers o on o.listing_id = l.id and o.status = 'accepted'
  where l.status = 'sold' and o.grams < l.grams
    and not exists (select 1 from public.lot_movements m
                    where m.reference = l.id::text and m.state = 'reserved' and m.grams < 0);
  ```
- **Listing status with pending offers (migration `20261218140000`).** Database only: no Edge Function or frontend change, so it can go on its own. It corrects any listing that is `active` while an offer on it is pending. Check afterwards; this should return no rows:

  ```sql
  select l.id, l.status
  from public.marketplace_listings l
  where l.status = 'active'
    and exists (select 1 from public.listing_offers o where o.listing_id = l.id and o.status = 'pending');
  ```
- **Late Mobile Money payments (migration `20261219090000`).** Database only. Before this, a payment that arrived after the deposit's time went to the unmatched queue; now an exact-amount payment quoting our reference is credited whatever the time. There is nothing to backfill: no callback function exists yet, so no payment has gone through the old rule. Run the two count queries at the top of `20261211242600_momo_deposit_fixes.sql` before applying it anyway.
- **Seeing and cancelling your own stock-loss requests (migration `20261219100000`).** Adds `list_my_stock_loss_requests()`; deploy the frontend with it, because the hub page now calls it. Nothing to backfill.
- **Price alert opt-out (migration `20261219110000`).** Adds `notification_opt_outs` and `set_notification_opt_out()` and replaces `_notify_price_published()`; deploy the frontend with it. Nobody has opted out, so every investor keeps getting alerts until they choose. Only price alerts can be turned off; the category list is a check constraint.
- **Approved stock losses release cost basis (migration `20261219140000`).** Database only: no Edge Function or frontend change. Before it, approving a loss of an *investor's* produce removed the grams but left the cost of those grams on the books, so a holding of 90 kg could still carry the cost of 100 kg. Losses of Luba's own stock were never affected. **Check whether any approved loss already did this** (an empty result means none did):

  ```sql
  select b.investor_id, b.lot_id,
         sum(b.grams_remaining) as costed_g,
         coalesce((select sum(m.grams) from public.lot_movements m
                    where m.lot_id = b.lot_id and m.owner_kind = 'investor' and m.owner_id = b.investor_id), 0) as held_g
  from public.lot_cost_balances b
  group by b.investor_id, b.lot_id
  having sum(b.grams_remaining) > coalesce((select sum(m.grams) from public.lot_movements m
                    where m.lot_id = b.lot_id and m.owner_kind = 'investor' and m.owner_id = b.investor_id), 0);
  ```

  Any row is a holding whose cost basis still covers grams that are gone (`costed_g` above `held_g`). The migration does not change them: releasing that cost moves a profit figure, so decide each one first. From now on approving such a loss is refused, and the request left pending, if the holding has no recorded cost, until the opening cost is recorded (Admin → Platform → Settings → Produce with no recorded cost).
- **Changing your own phone number (migration `20261219130000`).** Deploy in this order: the `dispatch-notifications` Edge Function first (the new `phone_changed` message lives in it), then the migration, then the frontend. If the migration goes first, the first change queues a message that fails as an unknown template and shows under Notification problems until the function is deployed; it retries. Nothing to backfill. Nothing proves the person owns the new number (that needs the phone OTP, which needs a verified SMS provider), so the alert to the old number and the email is the safeguard: if someone reports a number they did not change, look at the entry in the Audit trail for that profile.
- **Audit trail screen (migration `20261219120000`).** Adds two indexes on `audit_log` (building them locks nothing you use: the table is only appended to), `list_audited_tables()` and a narrower read policy: auditors no longer see the history of `contact_enquiries` and `enquiry_replies`, which hold the contents of messages from people outside the platform. Admins see everything. Deploy the frontend with it.
- **Staff passwords (no migration; `provision-staff-account` and the frontend change).** Redeploy the function (`npx --yes supabase@2.114.0 functions deploy provision-staff-account`) together with the frontend, because the approval dialog no longer sends a password and the function now refuses one. Then, in the Supabase dashboard:
  1. **Authentication → URL Configuration → Redirect URLs:** add `https://<your site>/reset-password`. Without it the link in a password-reset email is rejected.
  2. **Authentication → Providers → Email:** turn on **Secure password change** if your plan has it, and set the minimum password length to at least 12.
  3. Confirm the project can send email (the sign-in codes already need this).

  **Existing staff.** Every staff account created before this change had a password chosen by the admin who approved it, so that admin could sign in as them. Ask each staff member to set their own now (**Password** in the app bar). A staff member who forgets it can use **Forgot password?** on the sign-in page or simply sign in with an emailed code. There is nothing in the app that shows which staff have changed theirs.

## Two-person actions added 27 December 2026

One admin asks and a different admin approves. Nothing posts until approval.

| Action | Where |
| --- | --- |
| Recover a consignment advance (deducted from deliveries, mobile money or bank) | Admin → Farmer payouts → Advance recovery |
| Settlement adjustment (deduction or credit) | Admin → Farmer payouts → Adjustments awaiting approval |
| Cancel a farmer obligation with nothing settled | Admin → Farmer payouts → Cancel an obligation |
| Refund a marketplace or buy-back fee; reverse a marketplace trade | Admin → Overview → Refunds and reversals |

A trade reversal is refused if the seller's wallet cannot cover it, or the buyer no longer
has the produce. Buy-back reversals and storage-fee refunds do not exist. A manual
commercial sale (Admin → Commercial sales) still needs only one admin, sells Luba stock
only, and cannot be undone.
