-- Explicit Data API grants.
--
-- Until now these migrations never granted table access to the Data API roles.
-- They relied on Supabase's old default, which gave `anon`, `authenticated` and
-- `service_role` full privileges on every new table and view in `public`, and
-- then revoked what should not be there. Supabase has removed that default: new
-- projects since 30 May 2026, and every project from 30 Oct 2026. On such a
-- project every table here existed but could not be read, so the app showed
-- "permission denied for view current_prices", and `user_roles` was unreadable,
-- so even a platform admin got the investor screens.
-- (https://supabase.com/changelog/45329)
--
-- This migration states the Data API surface outright instead of inheriting it.
-- It is the privilege set the old defaults produced, minus what was never
-- intended:
--
--   * `anon` gets nothing. Sign-in goes through the Auth endpoints, not tables.
--     The old default also let `anon` read every view.
--   * `authenticated` gets SELECT everywhere the app reads, and row-level
--     security still decides which rows. It gets no write access to views, and
--     no TRUNCATE (which row-level security does not cover) or REFERENCES or
--     TRIGGER anywhere.
--   * Writes by `authenticated` exist only where a write policy exists:
--     commodities, hubs and hub_managers (admin-only policies). Everything else
--     changes through SECURITY DEFINER functions, as CLAUDE.md requires.
--   * `service_role` gets what Supabase gives it by default: the four row
--     privileges on tables and USAGE/SELECT on sequences.
--
-- Sequences need no grant for `authenticated`: none of the tables it can write
-- to has one. Functions are not touched here; each migration that needed to
-- restrict one already did so explicitly.
--
-- Safe to run on a project that still has the old defaults: it removes the
-- over-grants above and re-grants only what is listed. New tables and views
-- from here on need their own GRANT in the migration that creates them; the
-- test stub no longer grants anything by default, so forgetting fails in CI.

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- Tables and views. Views are security_invoker, so the caller's row-level
-- security on the underlying tables still applies.
grant select on all tables in schema public to authenticated;

grant insert, update, delete on
  public.commodities, public.hubs, public.hub_managers
to authenticated;

-- Server side: Edge Functions run as service_role.
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
