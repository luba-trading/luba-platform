-- Handing out a role needs two people.
--
-- The hole this closes: an admin could write to `user_roles` directly and grant
-- themselves `platform_admin` in one request, with nobody else involved.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');            -- a second admin
select tests.make_user(3, 'hub_manager');
select tests.make_user(4);                              -- an ordinary investor
select tests.approve_kyc(4);

-- ---------------------------------------------------------------------
-- 1. The old hole is shut
-- ---------------------------------------------------------------------
select tests.act_as(1);
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(1), 'platform_admin')$$,
  '%permission denied%', 'an admin can no longer grant a role with a direct insert');
select tests.raises($$insert into public.user_roles (user_id, role) values (tests.uid(4), 'platform_admin')$$,
  '%permission denied%', 'not to themselves, and not to anybody else');
select tests.raises($$delete from public.user_roles where user_id = tests.uid(2)$$,
  '%permission denied%', 'and cannot revoke one directly either');
select tests.raises($$truncate public.user_roles$$,
  '%permission denied%', 'truncate is refused too, which no row policy would have stopped');

-- ---------------------------------------------------------------------
-- 2. Asking
-- ---------------------------------------------------------------------
select tests.raises($$select public.request_role_change(tests.uid(4), 'hub_manager', 'grant', '   ')$$,
  '%Give a reason%', 'a request without a reason is refused');

select public.request_role_change(tests.uid(4), 'hub_manager', 'grant',
  'Covering Mbale hub while Sarah is on leave') as r1 \gset
select tests.eq((select status::text from public.role_change_requests where id = :'r1'::uuid),
  'pending', 'the request waits for somebody else');
select tests.eq((select count(*) from public.user_roles where user_id = tests.uid(4) and role = 'hub_manager')::int,
  0, 'and nothing has changed yet');

select tests.raises(format($$select public.request_role_change(%L::uuid, 'hub_manager', 'grant', 'again')$$, tests.uid(4)),
  '%already a pending request%', 'asking twice for the same role on the same person is refused');
select tests.raises($$select public.request_role_change(tests.uid(1), 'hub_manager', 'revoke', 'no')$$,
  '%does not have%', 'you cannot revoke a role somebody does not have');
select tests.raises(format($$select public.request_role_change(%L::uuid, 'investor', 'grant', 'no')$$, tests.uid(4)),
  '%already has%', 'nor grant one they already have');

-- Ask another admin, do not remove your own rights in a request nobody checks.
select tests.raises(format($$select public.request_role_change(%L::uuid, 'platform_admin', 'revoke', 'stepping down')$$, tests.uid(1)),
  '%Ask another admin%', 'an admin cannot request the removal of their own role');

-- ---------------------------------------------------------------------
-- 3. Approving, by somebody else
-- ---------------------------------------------------------------------
select tests.raises(format($$select public.approve_role_change(%L::uuid)$$, :'r1'),
  '%Somebody else must approve%', 'the requester cannot approve their own request');

select tests.act_as(2);
select public.approve_role_change(:'r1'::uuid, 'Checked with the hub manager');
select tests.eq((select count(*) from public.user_roles where user_id = tests.uid(4) and role = 'hub_manager')::int,
  1, 'a second admin approving is what grants the role');
select tests.eq((select status::text from public.role_change_requests where id = :'r1'::uuid),
  'approved', 'and the request records the decision');
select tests.eq((select decided_by from public.role_change_requests where id = :'r1'::uuid),
  tests.uid(2), 'with the name of the admin who decided it');
select tests.eq((select granted_by from public.user_roles where user_id = tests.uid(4) and role = 'hub_manager'),
  tests.uid(1), 'the role records who asked for it, not only who approved it');

select tests.raises(format($$select public.approve_role_change(%L::uuid)$$, :'r1'),
  '%already approved%', 'the same request cannot be approved twice');

-- ---------------------------------------------------------------------
-- 4. Rejecting
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_role_change(tests.uid(4), 'platform_admin', 'grant', 'make them an admin') as r2 \gset
select tests.act_as(2);
select tests.raises(format($$select public.reject_role_change(%L::uuid, ' ')$$, :'r2'),
  '%Give a reason%', 'rejecting needs a reason');
select public.reject_role_change(:'r2'::uuid, 'Not an admin role for a hub manager');
select tests.eq((select count(*) from public.user_roles where user_id = tests.uid(4) and role = 'platform_admin')::int,
  0, 'a rejected request grants nothing');
select tests.eq((select decision_note from public.role_change_requests where id = :'r2'::uuid),
  'Not an admin role for a hub manager', 'and keeps the reason');
select tests.eq((select public.is_admin() from (select 1) x)::text, 'true', '(the approver is still an admin)');

-- A rejected request is closed; the same change can be asked for again.
select tests.act_as(1);
select public.request_role_change(tests.uid(4), 'platform_admin', 'grant', 'reconsidering, with reasons') as r3 \gset
select tests.ok(:'r3'::uuid <> :'r2'::uuid, 'a closed request does not block a fresh one');

-- ---------------------------------------------------------------------
-- 5. The last admin cannot be removed
-- ---------------------------------------------------------------------
-- The realistic way to end up with nobody: two admins each ask for the other's
-- removal. The first approval succeeds (one admin remains). The second must be
-- refused, or there is nobody left to approve any future change.
select tests.act_as(1);
select public.cancel_role_change(:'r3'::uuid, 'not needed any more');
select public.request_role_change(tests.uid(2), 'platform_admin', 'revoke', 'cover ended') as ra \gset
select tests.act_as(2);
select public.request_role_change(tests.uid(1), 'platform_admin', 'revoke', 'mutual cleanup') as rb \gset

-- uid(2) approves uid(1)'s removal: uid(2) asked for ra but that was about
-- themselves, so this is a different person deciding uid(1)'s fate.
select tests.act_as(2);
select public.approve_role_change(:'ra'::uuid, null);
select tests.act_super();
select tests.eq((select count(*) from public.user_roles ur
                  join public.profiles p on p.id = ur.user_id
                 where ur.role = 'platform_admin' and p.is_active)::int, 1,
  'one active admin left once the first revocation is approved');

select tests.act_as(1);
select tests.raises(format($$select public.approve_role_change(%L::uuid)$$, :'rb'),
  '%nobody able to administer%', 'revoking the last admin is refused, so the platform cannot be locked out');
select public.reject_role_change(:'rb'::uuid, 'would leave nobody able to administer');
select tests.act_super();
select tests.eq((select count(*) from public.role_change_requests where id = :'rb'::uuid and status = 'rejected')::int,
  1, 'and the request is recorded as rejected rather than left hanging');
select tests.eq((select count(*) from public.user_roles where role = 'platform_admin')::int, 1,
  'the last admin still has their role');

-- ---------------------------------------------------------------------
-- 6. Who can see and do any of this
-- ---------------------------------------------------------------------
select tests.act_as(4);
select tests.eq((select public.is_admin() from (select 1) x)::text, 'false',
  '(a hub manager who was granted hub_manager is not an admin)');
select tests.act_as(3);
select tests.raises($$select * from public.list_role_change_requests()$$,
  '%Not allowed%', 'a hub manager cannot read the role change queue');
select tests.raises($$select public.request_role_change(tests.uid(3), 'platform_admin', 'grant', 'me too')$$,
  '%Only platform admins%', 'nor request a role for anybody');
select tests.eq((select count(*) from public.role_change_requests)::int, 0,
  'and sees no requests at all through the table');
select tests.raises($$insert into public.role_change_requests (user_id, role, action, reason, requested_by)
  values (tests.uid(3), 'platform_admin', 'grant', 'bypass', tests.uid(3))$$,
  '%permission denied%', 'nobody can write a request around the function');

-- ---------------------------------------------------------------------
-- 7. Withdrawing your own request
-- ---------------------------------------------------------------------
select tests.act_as(1);
select public.request_role_change(tests.uid(3), 'farmer', 'grant', 'changed my mind') as r7 \gset
select public.cancel_role_change(:'r7'::uuid, 'no longer needed');
select tests.eq((select status::text from public.role_change_requests where id = :'r7'::uuid),
  'cancelled', 'a requester can withdraw their own pending request');
select tests.eq((select count(*) from public.user_roles where user_id = tests.uid(3) and role = 'farmer')::int,
  0, 'and withdrawing grants nothing');
select tests.raises(format($$select public.cancel_role_change(%L::uuid, 'no')$$, :'r7'),
  '%already cancelled%', 'a closed request cannot be cancelled again');

-- A decided request is final, even for the table owner.
select tests.act_super();
select tests.raises($$update public.role_change_requests set status = 'pending'
  where id = (select id from public.role_change_requests where status = 'approved' limit 1)$$,
  '%already approved%', 'an approved request cannot be re-opened');
select tests.act_as(1);
select public.request_role_change(tests.uid(3), 'hub_manager', 'revoke', 'covering ended') as r8 \gset
select tests.act_super();
select tests.raises(format($$update public.role_change_requests set reason = 'rewritten' where id = %L::uuid$$, :'r8'),
  '%cannot change after it is requested%', 'nor can the reason be rewritten, by anyone');
select tests.raises($$delete from public.role_change_requests where true$$,
  '%append-only%', 'and history cannot be deleted');

rollback;
