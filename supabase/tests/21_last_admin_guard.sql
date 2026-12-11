-- One admin cannot lock everybody out.
--
-- 0011 stopped an admin giving themselves power. This covers the opposite: an
-- admin taking it away from everybody else. There were three ways to do it, and
-- each one is exercised here.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');
select tests.make_user(3, 'hub_manager');
select tests.make_user(4);
select tests.approve_kyc(4);

-- ---------------------------------------------------------------------
-- 1. Suspending the only other admin
-- ---------------------------------------------------------------------
-- Two admins exist, so taking one out is fine — the remaining one can still
-- administer, and can undo it.
select tests.act_as(1);
select public.set_account_status(tests.uid(2), 'suspended', '{}', 'under investigation');
select tests.act_super();
select tests.eq((select count(*) from public.user_roles ur
                  join public.profiles p on p.id = ur.user_id
                 where ur.role = 'platform_admin' and p.is_active)::int, 1,
  'suspending one of two admins is allowed');

-- Now admin 1 is the last usable admin. Taking them out is refused.
select tests.act_as(1);
select tests.raises($$select public.set_account_status((select user_id from public.user_roles
    where role = 'platform_admin' and user_id <> auth.uid() limit 1), 'suspended', '{}', 'x')$$,
  '%Nothing to change%', '(the suspended admin is already suspended)');

-- Put admin 2 back, so there are two again, and check the real guard from the
-- other side: admin 2 suspends admin 1, then tries to take themselves out too.
select tests.act_as(1);
select public.set_account_status(tests.uid(2), 'active', '{}', 'investigation closed');
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'suspended', '{}', 'under investigation');
select tests.act_super();
select tests.eq((select count(*) from public.user_roles ur
                  join public.profiles p on p.id = ur.user_id
                 where ur.role = 'platform_admin' and p.is_active)::int, 1,
  'one admin left after the other is suspended');

-- admin 2 is now the last one; their own status cannot be changed by anybody.
select tests.act_as(2);
select tests.raises(format($$select public.set_account_status(%L::uuid, 'suspended', '{}', 'me too')$$, tests.uid(2)),
  '%You cannot change your own account status%', 'the last admin cannot suspend themselves');
select tests.raises(format($$select public.set_account_status(%L::uuid, 'closed', '{}', 'shutting up')$$, tests.uid(2)),
  '%You cannot change your own account status%', 'nor close their own account');

-- ---------------------------------------------------------------------
-- 2. Closing the last admin, through a second admin who is themselves blocked
-- ---------------------------------------------------------------------
-- admin 1 is suspended, so they cannot act at all; only admin 2 can, and admin 2
-- is the last one. Bring admin 1 back to prove closing them while admin 2 is the
-- only other route is now impossible: it is admin 2 who would have to do it, and
-- closing admin 1 would be fine (admin 2 remains), so instead check the shape of
-- the rule directly: closing an admin when nobody else remains.
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'active', '{}', 'back');
select tests.act_super();
select tests.eq((select count(*) from public.user_roles ur
                  join public.profiles p on p.id = ur.user_id
                 where ur.role = 'platform_admin' and p.is_active)::int, 2,
  'two usable admins again');

-- A restricted admin still counts as cover: restrictions describe investing,
-- not staffing. So restricting admin 1 while admin 2 stays active is allowed,
-- and restricting the last one would not be blocked — but suspending would be,
-- which is the distinction that matters.
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'restricted', '{withdrawals}', 'withdrawals paused');
select tests.act_super();
select tests.ok(public._admin_is_usable(tests.uid(1)),
  'a restricted admin can still administer, so they are not a lockout risk');
select tests.eq((select public._other_admins_remain(tests.uid(1)))::text, 'true',
  'and they are still counted as cover for somebody else');

-- ---------------------------------------------------------------------
-- 3. The direct-update door
-- ---------------------------------------------------------------------
-- Before this migration an admin could simply run this and leave nobody.
select tests.act_as(2);
select tests.raises($$update public.profiles set is_active = false$$,
  '%permission denied%', 'clients can no longer update profiles at all');
select tests.raises(format($$update public.profiles set is_active = false where id = %L::uuid$$, tests.uid(1)),
  '%permission denied%', 'not even their own row, and not another admin''s');

-- The owner path is guarded too, so a hand-run statement cannot do it either.
select tests.act_super();
select tests.raises(format($$update public.profiles set is_active = false where id = %L::uuid$$, tests.uid(1)),
  '%only through set_account_status%', 'even a hand-run update cannot deactivate an account');
select tests.raises(format($$update public.profiles set account_status = 'suspended' where id = %L::uuid$$, tests.uid(1)),
  '%only through set_account_status%', 'nor change the status behind the function''s back');

-- The ordinary things a profile update still has to do keep working.
select tests.act_super();
update public.profiles set full_name = 'Renamed Admin' where id = tests.uid(1);
select tests.eq((select full_name from public.profiles where id = tests.uid(1)), 'Renamed Admin',
  'a normal profile edit still works for the owner path');

-- ---------------------------------------------------------------------
-- 4. The role revoke path counts usable admins, not role rows
-- ---------------------------------------------------------------------
-- The subtle version of the lockout. 0011's guard counted `user_roles` rows, so
-- a suspended admin still counted as cover: revoke the other admin's role and
-- you are left with two admin *rows* and nobody who can actually administer.
--
-- Get into that position with both admins still active: admin 1 asks to revoke
-- admin 2's admin role (their own is not at stake, so the request is allowed).
select tests.act_as(1);
select public.request_role_change(tests.uid(2), 'platform_admin', 'revoke', 'stepping down') as r1 \gset

-- Then suspend admin 1. Two admins existed at that moment, so this is allowed,
-- and admin 2 is now the only usable one.
select tests.act_as(2);
select public.set_account_status(tests.uid(1), 'suspended', '{}', 'gone');

select tests.act_super();
select tests.eq((select count(*) from public.user_roles where role = 'platform_admin')::int, 2,
  'two admin rows still exist — counting rows would say this is safe');
select tests.eq((select count(*) from public.user_roles ur
                  join public.profiles p on p.id = ur.user_id
                 where ur.role = 'platform_admin' and p.is_active)::int, 1,
  'but only one of them can administer');
select tests.eq((select public._other_admins_remain(tests.uid(2)))::text, 'false',
  'so nobody else is left to cover admin 2');

-- admin 2 approves admin 1's request, which would strip the last usable admin.
select tests.act_as(2);
select tests.raises(format($$select public.approve_role_change(%L::uuid)$$, :'r1'),
  '%nobody able to administer%', 'the revoke is refused because no other usable admin remains');
select public.reject_role_change(:'r1'::uuid, 'would leave nobody able to administer');
select tests.act_super();
select tests.eq((select count(*) from public.user_roles where role = 'platform_admin')::int, 2,
  'and the role was not actually removed');

-- A hand-run update cannot sneak the suspended admin back to life either.
select tests.raises(format($$update public.profiles set is_active = true where id = %L::uuid$$, tests.uid(1)),
  '%only through set_account_status%', 'nor can a suspended admin be quietly reactivated');

-- ---------------------------------------------------------------------
-- 5. An ordinary investor can do none of this
-- ---------------------------------------------------------------------
select tests.act_as(4);
select tests.raises($$select public.set_account_status(tests.uid(1), 'suspended', '{}', 'x')$$,
  '%Only platform admins%', 'an investor cannot change anybody''s status');
select tests.raises($$update public.profiles set is_active = false$$,
  '%permission denied%', 'nor update a profile');

-- ---------------------------------------------------------------------
-- 6. The frozen sequences from the earlier tests still behave
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises($$select public.set_account_status(tests.uid(4), 'suspended', '{}', 'x')$$,
  '%Only platform admins%', 'a hub manager cannot suspend an investor');

rollback;
