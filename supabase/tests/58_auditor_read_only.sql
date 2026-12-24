-- An auditor cannot change anything through the expiry runners or the invite list.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'auditor');
select tests.act_as(2);
select tests.raises($$select public.run_listing_expiry()$$, '%Only platform admins%', 'no listing expiry');
select tests.raises($$select public.run_momo_deposit_expiry()$$, '%Only platform admins%', 'no deposit expiry');
select tests.raises($$select public.run_buyback_expiry()$$, '%Only platform admins%', 'no buy-back expiry');
select count(*) from public.list_staff_invites();
select tests.act_as(1);
select public.run_listing_expiry();
select public.run_momo_deposit_expiry();
rollback;
