-- Who can change the landing page, and what a visitor sees.
begin;
select tests.make_user(1, 'platform_admin');
select tests.make_user(2);

select tests.act_as(2);
do $$ begin
  perform public.save_site_content('{"hero_title":"Hacked"}');
  raise exception 'FAIL: an investor edited the website';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
select tests.act_super();

select tests.act_as(1);
select public.save_site_content('{"hero_title":" Hello ","announcement":""}');
do $$ begin
  perform public.save_site_content('{"surprise":"x"}');
  raise exception 'FAIL: an unknown field was accepted';
exception when others then
  if sqlerrm like 'FAIL:%' then raise; end if;
end $$;
insert into public.commodities (code, name, show_on_website, is_active) values ('TSHOW', 'Shown', true, true), ('THIDE', 'Hidden', false, true);
insert into public.commodities (code, name, show_on_website, is_active) values ('TOFF', 'Switched off', true, false);
select tests.act_super();

set local role anon;
select tests.eq(public.public_site_content() -> 'content', '{"hero_title":"Hello"}'::jsonb, 'trimmed, blanks dropped');
select tests.eq(jsonb_array_length(public.public_site_content() -> 'commodities'), 1, 'only active commodities marked for the website (a switched-off one is not shown)');
select tests.eq(has_table_privilege('anon', 'public.site_content', 'select'), false, 'anon cannot read the table');
reset role;
rollback;
