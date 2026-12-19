-- Editing a farmer: a hub manager may correct the details of their own hub's farmers, but not
-- the phone number (payouts are sent to it), and not another hub's farmers. An admin may do both.
-- Nobody else may edit anyone, a number cannot be shared, and every change is audited.
begin;

select tests.make_user(1);                              -- investor
select tests.make_user(2, 'hub_manager');               -- manages Kabale
select tests.make_user(3, 'hub_manager');               -- manages Gulu
select tests.make_user(4, 'platform_admin');

insert into public.hubs (code, name) values ('KBL', 'Kabale'), ('GLU', 'Gulu');
insert into public.hub_managers (hub_id, user_id)
  select id, tests.uid(2) from public.hubs where code = 'KBL';
insert into public.hub_managers (hub_id, user_id)
  select id, tests.uid(3) from public.hubs where code = 'GLU';
select id as kabale from public.hubs where code = 'KBL' \gset
select id as gulu from public.hubs where code = 'GLU' \gset

select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'kabale'::uuid, 'Amina Nakato', '0772123456', 'Kisoro', 'Kabale') as amina \gset
select tests.act_as(3);
select public.register_farmer(gen_random_uuid(), :'gulu'::uuid, 'Peter Okello', '0701555000', 'Pece', 'Gulu') as peter \gset

-- 1. A hub manager corrects their own farmer's details, keeping the stored number.
select tests.act_as(2);
select public.update_farmer(:'amina'::uuid, 'Amina Nakato Mugisha', '256772123456', 'Kanungu', null);
select tests.act_super();
select tests.eq((select full_name from public.farmers where id = :'amina'::uuid), 'Amina Nakato Mugisha',
  'a hub manager can correct the name');
select tests.eq((select village from public.farmers where id = :'amina'::uuid), 'Kanungu',
  'and the village');
select tests.ok((select district is null from public.farmers where id = :'amina'::uuid),
  'and an empty district stays empty');
select tests.eq((select phone from public.farmers where id = :'amina'::uuid), '256772123456',
  'the number is untouched');

-- 2. The number is the admin''s alone: payouts go to it.
select tests.act_as(2);
select tests.raises(format($$select public.update_farmer(%L::uuid, 'Amina Nakato Mugisha', '0701999888', 'Kanungu', null)$$, :'amina'),
  '%Only a platform admin can change a farmer''s phone number%', 'a hub manager cannot change the number');
select tests.raises(format($$select public.update_farmer(%L::uuid, 'Amina Nakato Mugisha', null, 'Kanungu', null)$$, :'amina'),
  '%Only a platform admin can change a farmer''s phone number%',
  'nor remove it by leaving it out');
select tests.act_super();
select tests.eq((select phone from public.farmers where id = :'amina'::uuid), '256772123456',
  'so the number is still the one on file');

-- 3. Another hub's manager, and an ordinary investor, cannot edit.
select tests.act_as(3);
select tests.raises(format($$select public.update_farmer(%L::uuid, 'Not Hers', '256772123456', null, null)$$, :'amina'),
  '%Only a manager of the registering hub or a platform admin%', 'a manager of another hub cannot edit the farmer');
select tests.act_as(1);
select tests.raises(format($$select public.update_farmer(%L::uuid, 'Not Hers', '256772123456', null, null)$$, :'amina'),
  '%Only a manager of the registering hub or a platform admin%', 'an investor cannot edit a farmer');
select tests.act_super();
select tests.eq((select full_name from public.farmers where id = :'amina'::uuid), 'Amina Nakato Mugisha',
  'and the farmer is as the hub manager left her');

-- 4. An admin can change the number, in either written form, or remove it.
select tests.act_as(4);
select public.update_farmer(:'amina'::uuid, 'Amina Nakato Mugisha', '0701 999 888', 'Kanungu', null);
select tests.act_super();
select tests.eq((select phone from public.farmers where id = :'amina'::uuid), '256701999888',
  'an admin can change the number, stored in the 256 form');
select tests.act_as(4);
select tests.raises(format($$select public.update_farmer(%L::uuid, 'Amina Nakato Mugisha', '0701555000', null, null)$$, :'amina'),
  '%already registered%', 'a number that belongs to another farmer is refused');
select public.update_farmer(:'amina'::uuid, 'Amina Nakato Mugisha', null, 'Kanungu', null);
select tests.act_super();
select tests.ok((select phone is null from public.farmers where id = :'amina'::uuid),
  'an admin can remove it');

-- 5. Bad input is refused.
select tests.act_as(4);
select tests.raises(format($$select public.update_farmer(%L::uuid, '   ', null, null, null)$$, :'amina'),
  '%Enter the farmer''s name%', 'a blank name is refused');
select tests.raises(format($$select public.update_farmer(%L::uuid, 'Amina', '12345', null, null)$$, :'amina'),
  '%Ugandan mobile number%', 'a number that is not Ugandan is refused');
select tests.raises($$select public.update_farmer(gen_random_uuid(), 'Nobody', null, null, null)$$,
  '%Farmer not found%', 'an unknown farmer is refused');

-- 6. Changes are audited.
select tests.act_super();
select tests.ok(
  (select count(*) from public.audit_log where table_name = 'farmers' and action = 'UPDATE'
     and record_id = :'amina') >= 3,
  'each accepted edit wrote an audit row');

rollback;
