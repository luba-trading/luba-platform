-- Internal helpers must not be callable through the Data API.
--
-- Postgres lets everyone execute a new function unless that is revoked, and
-- every function in `public` is reachable as /rest/v1/rpc/<name>. Earlier
-- migrations revoke it from each underscore-prefixed helper, but three were
-- missed:
--
--   _allocate_commercial_sale(uuid)  SECURITY DEFINER, writes lot_movements, and
--                                    checks nothing about the caller. Anyone who
--                                    knew a fulfilled, unallocated sale's id
--                                    could have triggered its stock allocation.
--   _assert_transfer_actor, _staff_invite_assert_admin
--                                    Only raise or return; harmless on their own,
--                                    revoked so the rule has no exceptions.
--
-- Every caller of these is itself SECURITY DEFINER (fulfil_bulk_offer,
-- record_manual_commercial_sale, the four hub-transfer functions and the two
-- staff-invite functions), and those run as the function owner, so nothing that
-- works today stops working.
revoke execute on function public._allocate_commercial_sale(uuid)
  from public, anon, authenticated;
revoke execute on function public._assert_transfer_actor(uuid, text)
  from public, anon, authenticated;
revoke execute on function public._staff_invite_assert_admin()
  from public, anon, authenticated;
