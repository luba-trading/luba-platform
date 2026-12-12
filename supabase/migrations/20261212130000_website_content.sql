-- Admin-editable landing page: text, contacts, photos and which commodities
-- are shown. Visitors reach it only through public_site_content().

alter table public.commodities
  add column image_path text,
  add column show_on_website boolean not null default false;

-- One row. `content` holds only what an admin has changed; a missing key means
-- the page uses the wording built into the app.
create table public.site_content (
  id          boolean primary key default true check (id),
  content     jsonb not null default '{}'::jsonb,
  updated_by  uuid references public.profiles (id),
  updated_at  timestamptz not null default now()
);
insert into public.site_content default values;

create trigger audit_site_content after insert or update or delete on public.site_content
  for each row execute function public.audit_row_change();

alter table public.site_content enable row level security;
create policy site_content_select on public.site_content for select to authenticated using (public.can_read_all());
revoke all on public.site_content from anon, authenticated;
grant select on public.site_content to authenticated;
grant select, insert, update, delete on public.site_content to service_role;

create or replace function public.save_site_content(_content jsonb)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  _allowed constant text[] := array[
    'announcement', 'hero_eyebrow', 'hero_title', 'hero_text', 'hero_image_path',
    'about_title', 'about_text', 'how_title', 'how_text', 'how_image_path',
    'cta_title', 'cta_text', 'contact_phone', 'contact_email', 'contact_whatsapp', 'contact_address'];
  _key text;
  _value jsonb;
  _clean jsonb := '{}'::jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only a platform admin can edit the website';
  end if;
  if _content is null or jsonb_typeof(_content) <> 'object' then
    raise exception 'Website content must be an object';
  end if;
  for _key, _value in select * from jsonb_each(_content) loop
    if not _key = any (_allowed) then
      raise exception 'Unknown website field: %', _key;
    end if;
    if jsonb_typeof(_value) <> 'string' then
      raise exception 'Website field % must be text', _key;
    end if;
    if length(_value #>> '{}') > 600 then
      raise exception 'Website field % is longer than 600 characters', _key;
    end if;
    if btrim(_value #>> '{}') <> '' then
      _clean := _clean || jsonb_build_object(_key, btrim(_value #>> '{}'));
    end if;
  end loop;
  update public.site_content set content = _clean, updated_by = auth.uid(), updated_at = now() where id;
end;
$$;
revoke all on function public.save_site_content(jsonb) from public;
grant execute on function public.save_site_content(jsonb) to authenticated;

create or replace function public.public_site_content()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'content', coalesce((select content from public.site_content where id), '{}'::jsonb),
    'commodities', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'image_path', image_path) order by created_at, name)
      from public.commodities where show_on_website), '[]'::jsonb))
$$;
revoke all on function public.public_site_content() from public;
grant execute on function public.public_site_content() to anon, authenticated;

-- Website photos are public to read; only an admin can upload. No update or
-- delete: every upload gets a new name.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('website', 'website', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy luba_website_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'website' and public.is_admin());
