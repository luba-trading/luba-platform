-- Staff account provisioning: request -> approve (two-admin) -> account creation trigger.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');  -- second admin
select tests.make_user(3);                     -- plain investor

insert into public.hubs (code, name) values ('KLA', 'Kampala');
select id as hub from public.hubs where code = 'KLA' \gset

-- ---------------------------------------------------------------- request
select tests.act_as(3);
select tests.raises(
  $$select public.request_staff_invite('staff@example.com', 'Staff One', 'hub_manager', null, 'Need hub manager')$$,
  '%Only platform admins%',
  'a non-admin cannot request a staff invite'
);

select tests.act_as(1);
select tests.raises(
  $$select public.request_staff_invite('bad-email', 'X', 'hub_manager', null, 'reason')$$,
  '%valid email%',
  'invalid email is rejected'
);

select tests.raises(
  format($$select public.request_staff_invite('staff@example.com', 'Staff One', 'hub_manager', null, 'reason')$$),
  '%Hub manager invites require a hub%',
  'hub manager invite requires a hub'
);

select tests.raises(
  format($$select public.request_staff_invite('staff@example.com', 'Staff One', 'auditor', %L::uuid, 'reason')$$, :'hub'),
  '%only hub manager invites%',
  'non-hub-manager invite must not carry a hub'
);

select (public.request_staff_invite(
  'staff@example.com', 'Staff One', 'hub_manager', :'hub'::uuid, 'Operate Kampala hub'
)).id as invite_id \gset

select tests.eq(
  (select status::text from public.staff_invites where id = :'invite_id'::uuid),
  'pending',
  'invite is pending'
);

-- Duplicate pending email is blocked.
select tests.raises(
  format($$select public.request_staff_invite('staff@example.com', 'Staff One', 'hub_manager', %L::uuid, 'again')$$, :'hub'),
  '%pending invite%',
  'duplicate pending invite is rejected'
);

-- Existing account email is blocked.
select tests.raises(
  format($$select public.request_staff_invite((select email from public.profiles where id = tests.uid(3)), 'X', 'auditor', null, 'reason')$$),
  '%already exists%',
  'cannot invite an email that already has an account'
);

-- ---------------------------------------------------------------- list / visibility
select tests.eq(
  (select count(*)::int from public.list_staff_invites(null) where id = :'invite_id'::uuid),
  1,
  'admin can list the invite'
);

select tests.act_as(3);
select tests.raises(
  $$select * from public.list_staff_invites(null)$$,
  '%Not allowed%',
  'plain investor cannot list staff invites'
);

-- ---------------------------------------------------------------- maker-checker
-- The provisioning step is for the Edge Function, which calls it with the service key and
-- passes the admin it has just verified. A signed-in admin cannot call it from the browser.
select tests.act_as(2);
select tests.raises(
  format($$select public._approve_staff_invite_for_provision(%L::uuid, tests.uid(2))$$, :'invite_id'),
  '%permission denied%',
  'an admin cannot call the provisioning step directly from the browser'
);

-- Called the way the Edge Function calls it, it still enforces two people.
select tests.act_super();
select tests.raises(
  format($$select public._approve_staff_invite_for_provision(%L::uuid, tests.uid(1))$$, :'invite_id'),
  '%Somebody else must approve%',
  'requester cannot approve their own staff invite'
);

-- ---------------------------------------------------------------- approve + trigger activation
select tests.ok(
  (select (public._approve_staff_invite_for_provision(:'invite_id'::uuid, tests.uid(2))).status = 'approved'),
  'a different admin can approve the invite'
);

-- Simulate the edge function creating the auth user: the trigger provisions role/hub.
select tests.act_super();
-- Only the columns the local auth.users stub has; the trigger reads email and the metadata.
insert into auth.users (id, email, raw_user_meta_data)
values (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'staff@example.com',
  jsonb_build_object('staff_invite_id', :'invite_id'::text, 'full_name', 'Staff One')
);

select tests.eq(
  (select status::text from public.staff_invites where id = :'invite_id'::uuid),
  'activated',
  'invite is activated after account creation'
);

select tests.eq(
  (select auth_user_id::text from public.staff_invites where id = :'invite_id'::uuid),
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'invite records the auth user id'
);

select tests.ok(
  exists (select 1 from public.user_roles where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid and role = 'hub_manager'),
  'staff account gets invited role'
);

select tests.ok(
  not exists (select 1 from public.user_roles where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid and role = 'investor'),
  'staff account does not get investor role'
);

select tests.ok(
  not exists (select 1 from public.money_accounts where owner_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid and account_type = 'investor_wallet'),
  'staff account does not get investor wallet'
);

select tests.ok(
  exists (select 1 from public.hub_managers where user_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid and hub_id = :'hub'::uuid),
  'hub manager is assigned to the invited hub'
);

-- ---------------------------------------------------------------- revoke path
select tests.act_as(1);
select (public.request_staff_invite('other@example.com', 'Other', 'auditor', null, 'Auditor')).id as invite2 \gset
select public.revoke_staff_invite(:'invite2'::uuid, 'no longer needed');
select tests.eq((select status::text from public.staff_invites where id = :'invite2'::uuid), 'revoked', 'pending invite can be revoked');

rollback;
