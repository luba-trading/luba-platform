-- Agreement term options, and payment terms that drive the settlement.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'hub_manager');
select tests.make_user(3, 'platform_admin');
select tests.make_user(4);   -- signup already grants investor

insert into public.hubs (code, name) values ('MBL', 'Mbale');
insert into public.hub_managers (hub_id, user_id) select id, tests.uid(2) from public.hubs where code = 'MBL';
select id as hub from public.hubs where code = 'MBL' \gset
insert into public.commodities (code, name, is_active) values ('BEANS', 'Beans', true);
select id as beans from public.commodities where code = 'BEANS' \gset

create function pg_temp.opt(_field text, _arr public.supply_arrangement, _label text) returns uuid language sql security definer as
  $$ select id from public.agreement_term_options where field = _field and arrangement is not distinct from _arr and label = _label $$;

-- ---- who can see and change the options
select tests.act_as(4);
select tests.eq((select count(*) from public.list_agreement_term_options())::int, 0, 'an investor sees no term options');
select tests.raises(format($$select public.save_agreement_term_option(null, 'delivery', null, null, 'X')$$), '%Only platform admins%',
  'an investor cannot add an option');
select tests.raises($$select count(*) from public.agreement_term_options$$, '%permission denied%',
  'the table is closed to signed-in users');

select tests.act_as(2);
select tests.ok((select count(*) from public.list_agreement_term_options()) >= 16, 'a hub manager sees the starting list');
select tests.raises(format($$select public.save_agreement_term_option(null, 'delivery', null, null, 'X')$$), '%Only platform admins%',
  'a hub manager cannot add an option');

-- ---- the admin adds, renames and retires options
select tests.act_as(1);
select (public.save_agreement_term_option(null, 'payment', 'outright', null, 'Credit 60 days', 'credit', 60, 60)).id as c60 \gset
select tests.ok((select credit_days = 60 and settlement = 'credit' from public.list_agreement_term_options(true) where id = :'c60'::uuid), 'a credit option is saved with its days');
select tests.raises($$select public.save_agreement_term_option(null, 'payment', 'outright', null, 'Credit 60 days', 'credit', 60, 1)$$, '%duplicate%',
  'the same option cannot be added twice');
select tests.raises($$select public.save_agreement_term_option(null, 'payment', 'consignment', null, 'On credit', 'credit', 30, 1)$$, '%outright%',
  'consignment cannot be on credit');
select tests.raises($$select public.save_agreement_term_option(null, 'payment', 'outright', null, 'No days', 'credit', null, 1)$$, '%credit days%',
  'a credit option needs its days');
select tests.raises(format($$select public.save_agreement_term_option(%L, 'payment', 'outright', null, 'Renamed', 'immediate', null, 1)$$, :'c60'), '%cannot be changed%',
  'what a payment term does cannot be changed after the fact');
select public.save_agreement_term_option(null, 'quality', null, :'beans'::uuid, 'Maximum 14% moisture', null, null, 5);
select tests.ok(exists (select 1 from public.list_agreement_term_options() where commodity_name = 'Beans' and label = 'Maximum 14% moisture'),
  'a quality option can be set for one commodity');
select tests.raises(format($$select public.set_agreement_term_option_active(%L, false)$$, pg_temp.opt('delivery', null, 'Other (specify)')), '%never blocked%',
  'the Other option cannot be switched off');
select public.set_agreement_term_option_active(:'c60'::uuid, false);
select tests.ok(not exists (select 1 from public.list_agreement_term_options() where id = :'c60'::uuid), 'a retired option disappears from the list');
select tests.ok(exists (select 1 from public.list_agreement_term_options(true) where id = :'c60'::uuid), 'the admin can still see it');
select tests.raises(format($$delete from public.agreement_term_options where id = %L$$, :'c60'), '%permission denied%',
  'options are retired, never deleted');

-- ---- payment terms drive the settlement
select tests.act_as(2);
select public.register_farmer(gen_random_uuid(), :'hub'::uuid, 'Godwin', '0772909099', 'V', 'D') as farmer \gset

-- Missing payment options are refused for both arrangements, even through the RPC.
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, %L, null, null, 3000)$$,
  :'hub', :'beans', :'farmer'), '%Choose the payment terms%', 'outright requires payment terms');
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'consignment', 100000, 0, 0, %L)$$,
  :'hub', :'beans', :'farmer'), '%Choose the payment terms%', 'consignment requires payment terms');
select tests.eq((select count(*) from public.stock_lots)::int, 0, 'a missing term creates no lot');


-- Cash on delivery: no obligation.
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'beans'::uuid, 'outright', 500000, 0, 0, :'farmer'::uuid, null, null, 3000, null,
  null, null, null, null, null, pg_temp.opt('payment', 'outright', 'Cash on delivery'))).id as cash \gset
select tests.eq((select payment_terms from public.stock_lots where id = :'cash'::uuid), 'Cash on delivery', 'the label is kept on the lot');
select tests.eq((select payment_settlement from public.stock_lots where id = :'cash'::uuid), 'immediate', 'cash is recorded as paid now');
select tests.eq((select count(*) from public.farmer_credit_requests where lot_id = :'cash'::uuid)::int, 0, 'cash raises no credit request');

-- Credit 30 days: a credit request with the due date, in the same step as the lot.
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'beans'::uuid, 'outright', 500000, 200000, 0, :'farmer'::uuid, null, null, 3000, 'DN-1',
  null, null, null, null, null, pg_temp.opt('payment', 'outright', 'Credit 30 days'))).id as cr \gset
select tests.eq((select amount_ugx from public.farmer_credit_requests where lot_id = :'cr'::uuid), 1500000::bigint, 'credit is accepted kg times the price');
select tests.eq((select due_date from public.farmer_credit_requests where lot_id = :'cr'::uuid),
  ((now() at time zone 'Africa/Kampala')::date + 30), 'the due date is delivery date plus the credit days');
select tests.eq((select payment_settlement from public.stock_lots where id = :'cr'::uuid), 'credit', 'the lot records that it is on credit');

-- Credit needs a farmer and a price, and a refusal leaves nothing behind.
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, null, null, null, 3000, null, null, null, null, null, null, %L)$$,
  :'hub', :'beans', pg_temp.opt('payment', 'outright', 'Credit 14 days')), '%named farmer%', 'credit without a farmer is refused');
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, %L, null, null, null, null, null, null, null, null, null, %L)$$,
  :'hub', :'beans', :'farmer', pg_temp.opt('payment', 'outright', 'Credit 14 days')), '%agreed price%', 'credit without a price is refused');
select tests.eq((select count(*) from public.stock_lots)::int, 2, 'a refused delivery records no lot');

-- Other (specify): the hub manager says whether it was paid or is on credit.
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, %L, null, null, 3000, null, null, null, null, null, null, %L)$$,
  :'hub', :'beans', :'farmer', pg_temp.opt('payment', 'outright', 'Other (specify)')), '%Describe%', 'Other needs a description');
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, %L, null, null, 3000, null, null, null, null, null, null, %L, 'Half now, half later')$$,
  :'hub', :'beans', :'farmer', pg_temp.opt('payment', 'outright', 'Other (specify)')), '%paid now or is on credit%', 'Other on an outright purchase must say paid or credit');
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'beans'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, null, null, 3000, null,
  null, null, null, null, null, pg_temp.opt('payment', 'outright', 'Other (specify)'), 'Pay at month end', 'credit', (current_date + 45))).id as oth \gset
select tests.eq((select payment_terms from public.stock_lots where id = :'oth'::uuid), 'Other: Pay at month end', 'the Other text is kept on the lot');
select tests.eq((select due_date from public.farmer_credit_requests where lot_id = :'oth'::uuid), (current_date + 45), 'Other on credit uses the due date given');

-- The wrong arrangement, free text and a retired option are all refused.
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'consignment', 100000, 0, 0, %L, null, null, null, null, null, null, null, null, null, %L)$$,
  :'hub', :'beans', :'farmer', pg_temp.opt('payment', 'outright', 'Cash on delivery')), '%not offered for this arrangement%', 'an outright term cannot be used on a consignment');
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, %L, null, null, 3000, null, null, 'credit 30 days')$$,
  :'hub', :'beans', :'farmer'), '%Choose the payment terms%', 'typed payment terms are no longer accepted');
select tests.raises(format($$select public.receive_delivery(gen_random_uuid(), %L, %L, 'outright', 100000, 0, 0, %L, null, null, 3000, null, null, null, null, null, null, %L)$$,
  :'hub', :'beans', :'farmer', :'c60'), '%not available%', 'a retired term cannot be chosen');

-- Consignment: settlement after sale, no credit.
select (public.receive_delivery(gen_random_uuid(), :'hub'::uuid, :'beans'::uuid, 'consignment', 100000, 0, 0, :'farmer'::uuid, null, null, null, null,
  null, null, null, null, null, pg_temp.opt('payment', 'consignment', 'Settlement after sale'))).id as cons \gset
select tests.eq((select payment_settlement from public.stock_lots where id = :'cons'::uuid), 'after_sale', 'consignment is settled after sale');
select tests.eq((select count(*) from public.farmer_credit_requests where lot_id = :'cons'::uuid)::int, 0, 'consignment raises no credit request');

-- A retry (same request id) returns the same lot and raises no second credit request.
select gen_random_uuid() as rid \gset
select (public.receive_delivery(:'rid'::uuid, :'hub'::uuid, :'beans'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, null, null, 3000, null,
  null, null, null, null, null, pg_temp.opt('payment', 'outright', 'Credit 7 days'))).id as first_try \gset
select tests.eq((public.receive_delivery(:'rid'::uuid, :'hub'::uuid, :'beans'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, null, null, 3000, null,
  null, null, null, null, null, pg_temp.opt('payment', 'outright', 'Credit 7 days'))).id, :'first_try'::uuid, 'a retry returns the same lot');
select tests.eq((public.receive_delivery(:'rid'::uuid, :'hub'::uuid, :'beans'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, null, null, 3000, null)).id,
  :'first_try'::uuid, 'a retry without terms returns the original lot without making another');
select tests.eq((select count(*) from public.farmer_credit_requests where lot_id = :'first_try'::uuid)::int, 1, 'a retry raises no second credit request');

rollback;