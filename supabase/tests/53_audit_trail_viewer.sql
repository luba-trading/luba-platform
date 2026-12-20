-- What the Audit trail screen relies on: admins and auditors can read the log and the list of
-- what it records, nobody else can, and the lookups it makes are indexed.
begin;

select tests.make_user(1);                              -- investor
select tests.make_user(2, 'auditor');
select tests.make_user(3, 'platform_admin');
select tests.make_user(4, 'hub_manager');

-- Some history to read: a settings change by the admin, and a business event with no table behind it.
select tests.act_as(3);
select public.update_platform_settings('{"trade_fee_ugx": 1500}'::jsonb, 'Fee review');
select tests.act_super();
insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (tests.uid(3), 'INSERT', 'opening_cost', 'rec-1', '{"grams": 1000}'::jsonb);

-- An enquiry from someone outside the platform, and a reply to it.
insert into public.audit_log (actor_id, action, table_name, record_id, new_data)
  values (null, 'INSERT', 'contact_enquiries', 'enq-1', '{"email": "farmer@example.com", "message": "Hello"}'::jsonb),
         (tests.uid(3), 'INSERT', 'enquiry_replies', 'rep-1', '{"body": "Thanks"}'::jsonb);

-- 1. The list of what is recorded includes tables and business events, once each, in order.
select tests.act_as(2);
select tests.ok(exists (select 1 from public.list_audited_tables() where table_name = 'platform_settings'),
  'an auditor sees the settings table in the list');
select tests.ok(exists (select 1 from public.list_audited_tables() where table_name = 'opening_cost'),
  'and a business event that is not a table');
select tests.eq((select count(*) from public.list_audited_tables())::int,
                (select count(distinct table_name) from public.audit_log
                  where table_name <> all (public.audit_hidden_from_auditors()))::int,
  'every name an auditor may read is listed exactly once');
select tests.eq((select array_agg(table_name) from public.list_audited_tables()),
                (select array_agg(table_name order by table_name) from (select distinct table_name from public.audit_log
                  where table_name <> all (public.audit_hidden_from_auditors())) d),
  'in alphabetical order');

-- 1b. What an auditor must not see: the contents of messages from people outside the platform.
select tests.eq((select count(*) from public.audit_log where table_name in ('contact_enquiries', 'enquiry_replies'))::int, 0,
  'an auditor sees no entry about an enquiry or a reply');
select tests.ok(not exists (select 1 from public.list_audited_tables() where table_name in ('contact_enquiries', 'enquiry_replies')),
  'and they are not offered in the list');
select tests.ok((select count(*) from public.audit_log) > 0, 'while everything else is still readable');

-- 2. Reading the log: auditors and admins can, nobody else.
select tests.ok((select count(*) from public.audit_log) > 0, 'an auditor can read the log');
select tests.act_as(3);
select tests.ok((select count(*) from public.audit_log) > 0, 'and so can an admin');
select tests.ok(exists (select 1 from public.list_audited_tables()), 'and the list');
select tests.eq((select count(*) from public.audit_log where table_name in ('contact_enquiries', 'enquiry_replies'))::int, 2,
  'an admin sees the enquiry entries an auditor does not');
select tests.ok(exists (select 1 from public.list_audited_tables() where table_name = 'contact_enquiries'),
  'and they are in the admin''s list');
select tests.act_as(1);
select tests.eq((select count(*) from public.audit_log)::int, 0, 'an investor sees no entries');
select tests.raises($$select * from public.list_audited_tables()$$, '%Only admins and auditors%',
  'and cannot ask what is recorded');
select tests.act_as(4);
select tests.eq((select count(*) from public.audit_log)::int, 0, 'a hub manager sees no entries either');
select tests.raises($$select * from public.list_audited_tables()$$, '%Only admins and auditors%',
  'nor the list');

-- 3. The screen shows who did it, so an auditor must be able to read the actor's name.
select tests.act_as(2);
select tests.eq((select full_name is not null or email is not null
                   from public.profiles where id = tests.uid(3)), true,
  'an auditor can read the name of the person who made a change');

-- 4. A settings change keeps its reason with the entry.
select tests.eq((select new_data ->> 'note' from public.audit_log
                  where table_name = 'platform_settings' and new_data ->> 'note' = 'Fee review' limit 1),
  'Fee review', 'the reason given for a settings change is in the entry');

-- 5. The lookups the screen makes are indexed.
select tests.ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'audit_log'
                          and indexname = 'audit_log_actor_idx'), 'by person');
select tests.ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'audit_log'
                          and indexname = 'audit_log_record_idx'), 'by record');
select tests.ok(exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'audit_log'
                          and indexname = 'audit_log_table_idx'), 'and by table');

-- 6. Signed out and the public cannot call the list.
select tests.act_super();
select tests.ok(not has_function_privilege('anon', 'public.list_audited_tables()', 'execute'), 'the public cannot call it');
select tests.ok(has_function_privilege('authenticated', 'public.list_audited_tables()', 'execute'), 'signed-in users can, and are checked inside');

rollback;
