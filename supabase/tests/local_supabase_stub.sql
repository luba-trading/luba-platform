-- Minimal stand-ins for the Supabase pieces the migrations rely on.
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text, phone text, raw_user_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as
$$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create schema storage;
create table storage.buckets (
  id text primary key, name text, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id), name text, owner uuid
);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as
$$ select (string_to_array(name, '/'))[1:greatest(array_length(string_to_array(name, '/'), 1) - 1, 0)] $$;
grant usage on schema public, auth, storage to anon, authenticated, service_role;
-- Supabase's current default for new projects (and, since 30 Oct 2026, existing
-- ones): objects created in `public` get NO grants for the Data API roles. A
-- table, view or sequence is reachable only after an explicit GRANT. The stub
-- matches that, so a migration that forgets a grant fails here, not in a browser.
-- https://supabase.com/changelog/45329
grant select on all tables in schema storage to authenticated;
grant select, insert on storage.objects to authenticated;

-- Minimal pg_cron / pg_net stand-ins, so the scheduling migration can be
-- applied in tests without either extension's background workers.
create schema if not exists cron;
create table cron.job (
  jobid bigserial primary key, jobname text unique, schedule text, command text,
  nodename text default 'localhost', nodeport int default 5432,
  database text default current_database(), username text default 'postgres',
  active boolean default true
);
create function cron.schedule(_name text, _schedule text, _command text) returns bigint
language sql as $$
  insert into cron.job (jobname, schedule, command) values (_name, _schedule, _command)
  on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
  returning jobid
$$;
create function cron.unschedule(_name text) returns boolean language plpgsql as $$
begin
  delete from cron.job where jobname = _name;
  return found;
end $$;

create schema if not exists net;
create function net.http_post(url text, headers jsonb default '{}'::jsonb,
                              body jsonb default '{}'::jsonb,
                              timeout_milliseconds int default 5000) returns bigint
language sql as $$ select 1::bigint $$;

-- Minimal Vault stand-in (Supabase ships the real one).
create schema if not exists vault;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text);
create view vault.decrypted_secrets as
  select id, name, secret as decrypted_secret from vault.secrets;
