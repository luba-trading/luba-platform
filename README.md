# Luba Commodity Trading Platform

Web platform for trading real agricultural commodities in Uganda. Investors fund a UGX wallet, buy and sell commodities by the kilogram, and either keep them in a regional hub or collect them. Farmers deliver stock to hubs, hub managers record stock movements, and admins publish prices twice a day.

The architecture rules and roles live in [CLAUDE.md](CLAUDE.md), and agreed business decisions and open questions live in [docs/BUSINESS_DECISIONS.md](docs/BUSINESS_DECISIONS.md). Read both before changing anything.

## Stack

React + TypeScript (Vite) on the front end, Supabase (Postgres, row-level security, Edge Functions, Storage) on the back end.

## Getting started (Windows / PowerShell)

```powershell
npm install
Copy-Item .env.example .env.local   # then fill in the project URL and publishable key
npm run dev
```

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

Money is stored as whole UGX in `bigint`; weight is stored as grams in `bigint`. Ledger, price-history and audit tables are append-only.
