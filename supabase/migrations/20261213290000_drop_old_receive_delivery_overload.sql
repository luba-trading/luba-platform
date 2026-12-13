-- Remove the 12-argument receive_delivery left behind by 20261213250000.
-- ----------------------------------------------------------------------
-- That migration added agreement-terms parameters with `create or replace`, but a
-- different parameter list is a different function, so the old one stayed. Every call
-- that leaves out the new optional arguments (the app, and nearly every SQL test) then
-- matched both and failed with "function receive_delivery(...) is not unique".
-- The 17-argument version accepts every call the old one did, so nothing is lost.

drop function if exists public.receive_delivery(
  uuid, uuid, uuid, public.supply_arrangement, bigint, bigint, bigint, uuid, text, text, bigint, text
);
