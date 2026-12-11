-- =====================================================================
-- A farmer can see their own record
-- =====================================================================
-- `farmers_select` let hub staff read farmers but not the farmer. The row was
-- invisible to the person it describes, which broke anything that asks the
-- database "is this person a farmer?" while signed in as that person — for
-- example the payout list, whose row filter joins `farmers` under the caller's
-- own permissions, or a screen where a farmer checks their own details.
--
-- Only the farmer's own row is added here. Names, phone numbers and ID details
-- of every other farmer stay with hub staff and admins, because a farmer has no
-- business browsing the register.

drop policy farmers_select on public.farmers;
create policy farmers_select on public.farmers for select to authenticated
  using (public.can_read_all() or public.is_hub_manager_of(hub_id) or user_id = auth.uid());
