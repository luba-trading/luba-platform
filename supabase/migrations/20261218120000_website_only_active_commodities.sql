-- The landing page listed every commodity flagged "show on website", including
-- ones switched off (is_active = false) that are not trading and have no price,
-- so visitors saw products Luba does not sell (e.g. Groundnuts and Rice shown with
-- dashes in the price table). Only active commodities are shown now. The flag
-- still decides which active ones appear; turning a commodity back on brings it
-- back to the page with no other change.
create or replace function public.public_site_content()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'content', coalesce((select content from public.site_content where id), '{}'::jsonb),
    'commodities', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'image_path', image_path) order by created_at, name)
      from public.commodities where show_on_website and is_active), '[]'::jsonb))
$$;
revoke all on function public.public_site_content() from public;
grant execute on function public.public_site_content() to anon, authenticated;
