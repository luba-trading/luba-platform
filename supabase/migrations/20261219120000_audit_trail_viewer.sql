-- Reading the audit trail: indexes and a list of what it records
-- =====================================================================
-- `audit_log` has been written by triggers on 49 tables and by a handful of business actions
-- (opening costs, consignment buy-outs, farmer prices) since the foundation migration, and
-- admins and auditors may read it (`audit_log_select` is `can_read_all()`), but nothing showed
-- it. This is what the new Audit trail screen needs from the database:
--
--   * Indexes for the questions an auditor asks. Until now the only index was
--     (table_name, created_at), so "what did this person change?" and "what happened to this
--     record?" would each have read the whole table. Both are cheap to add to an append-only
--     table and are needed before the table is large, not after.
--   * `list_audited_tables()`: the names to offer in the table filter. They cannot be taken from
--     the triggers alone: some entries are business events written directly under a name that is
--     not a table (`opening_cost`, `consignment_buyout`, `farmer_price_set`, ...). The list is
--     read from the log itself, with a skip scan so it stays fast however many rows there are.
--
-- One access change, and it narrows access. `audit_log` copies whole rows, so it can show an
-- auditor data they cannot read from the table itself. Checked against every audited table, the
-- one that matters is people outside the platform: `contact_enquiries` and `enquiry_replies` hold
-- the name, email, phone number and message of someone who wrote to Luba, and auditors have no
-- read access to them (admins read them through a function). Their history is therefore hidden
-- from auditors in the log as well, here in the database, not only on the screen. Admins see all
-- of it. The other audited tables an auditor cannot read directly are operational records
-- (stocktakes, quality inspections, rejected stock, hub deactivations, farmer disbursements) or
-- public configuration, which an auditor reviewing the platform is meant to be able to follow.

create index if not exists audit_log_actor_idx  on public.audit_log (actor_id, created_at desc);
create index if not exists audit_log_record_idx on public.audit_log (record_id, created_at desc);

-- Tables whose history an auditor may not read. Kept in one place so the policy and the list agree.
create or replace function public.audit_hidden_from_auditors()
returns text[]
language sql immutable parallel safe set search_path = ''
as $$ select array['contact_enquiries', 'enquiry_replies']::text[] $$;
revoke all on function public.audit_hidden_from_auditors() from public, anon, authenticated;
grant execute on function public.audit_hidden_from_auditors() to authenticated;

drop policy if exists audit_log_select on public.audit_log;
create policy audit_log_select on public.audit_log
  for select to authenticated
  using (
    public.is_admin()
    or (public.can_read_all() and not (table_name = any (public.audit_hidden_from_auditors())))
  );

create or replace function public.list_audited_tables()
returns table (table_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.can_read_all() then
    raise exception 'Only admins and auditors can read the audit trail'
      using errcode = 'insufficient_privilege';
  end if;
  return query
  with recursive t as (
    (select a.table_name from public.audit_log a order by a.table_name limit 1)
    union all
    select (select a.table_name from public.audit_log a where a.table_name > t.table_name
             order by a.table_name limit 1)
      from t where t.table_name is not null
  )
  select t.table_name from t
   where t.table_name is not null
     and (public.is_admin() or not (t.table_name = any (public.audit_hidden_from_auditors())));
end;
$$;
revoke all on function public.list_audited_tables() from public, anon, authenticated;
grant execute on function public.list_audited_tables() to authenticated;

comment on function public.list_audited_tables() is
  'The names that appear in audit_log.table_name, for the Audit trail filter. Admins and auditors only.';
