-- Inter-warehouse transfers: request -> approve -> dispatch -> receive, with maker-checker,
-- in-transit stock reservation, and discrepancy close.
begin;
-- Explicit payment terms for delivery fixtures.
select id as fixture_cash_term from public.agreement_term_options where field = 'payment' and arrangement = 'outright' and label = 'Cash on delivery' \gset


select tests.make_user(1, 'platform_admin');
select tests.make_user(2, 'platform_admin');      -- second admin (approver / discrepancy closer)
select tests.make_user(3, 'hub_manager');        -- source hub manager
select tests.make_user(4, 'hub_manager');        -- destination hub manager
select tests.make_user(5);                        -- plain investor

insert into public.commodities (code, name, is_active) values ('MAIZE', 'Maize', true);
insert into public.hubs (code, name) values ('KLA', 'Kampala'), ('MBR', 'Mbarara');
select id as maize from public.commodities where code = 'MAIZE' \gset
select id as kla from public.hubs where code = 'KLA' \gset
select id as mbr from public.hubs where code = 'MBR' \gset
insert into public.hub_managers (hub_id, user_id) values (:'kla'::uuid, tests.uid(3)), (:'mbr'::uuid, tests.uid(4));

-- Seed 100 kg at source hub (KLA) as Luba-owned outright stock.
select tests.act_as(1);
select public.register_farmer(gen_random_uuid(), :'kla'::uuid, 'Farmer F', '0772000001', 'V', 'D') as farmer \gset
select public.receive_delivery(gen_random_uuid(), :'kla'::uuid, :'maize'::uuid, 'outright', 100000, 0, 0, :'farmer'::uuid, 'A', null, 1000, 'seed-delivery', _payment_term_id => :'fixture_cash_term'::uuid);

select tests.act_super();
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'kla'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'available'),
  100000::bigint,
  'source hub starts with 100 kg available'
);

-- Hub manager requests a 60 kg transfer KLA -> MBR.
select tests.act_as(3);
select (public.request_hub_transfer(
  '11111111-1111-1111-1111-111111111111'::uuid,
  :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 60, 'TR-001', 'move stock'
)).id as transfer_id \gset

select tests.eq(
  (select status::text from public.hub_transfers where id = :'transfer_id'::uuid),
  'requested',
  'transfer is requested'
);

-- Same client_request_id is idempotent.
select tests.eq(
  (public.request_hub_transfer(
    '11111111-1111-1111-1111-111111111111'::uuid,
    :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 60, 'TR-001', 'move stock'
  )).id,
  :'transfer_id'::uuid,
  'same client request returns the same transfer'
);

-- A plain investor cannot request.
select tests.act_as(5);
select tests.raises(
  format($$select public.request_hub_transfer(gen_random_uuid(), %L::uuid, %L::uuid, 'MAIZE', 'luba', null, 1, null, null)$$, :'kla', :'mbr'),
  '%do not manage%',
  'a plain investor cannot request a transfer'
);

-- The hub manager requested it, so a different person (admin 1) can approve it.
select tests.act_as(1);
select public.approve_hub_transfer(:'transfer_id'::uuid);
select tests.eq((select status::text from public.hub_transfers where id = :'transfer_id'::uuid), 'approved', 'admin approves transfer');

-- Maker-checker: an admin who requests a transfer cannot approve it.
select (public.request_hub_transfer(
  '22222222-2222-2222-2222-222222222222'::uuid,
  :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 1, 'TR-SELF', null
)).id as self_t \gset
select tests.raises(
  format($$select public.approve_hub_transfer(%L::uuid)$$, :'self_t'),
  '%different admin%',
  'an admin cannot approve their own transfer request'
);
select tests.act_as(2);
select public.approve_hub_transfer(:'self_t'::uuid);
select public.cancel_hub_transfer(:'self_t'::uuid, 'cleanup');
select tests.eq((select status::text from public.hub_transfers where id = :'self_t'::uuid), 'cancelled', 'approved transfer can be cancelled before dispatch');

-- Dispatch by source hub manager moves available -> in_transit.
select tests.act_as(3);
select public.dispatch_hub_transfer(:'transfer_id'::uuid);

select tests.eq((select status::text from public.hub_transfers where id = :'transfer_id'::uuid), 'in_transit', 'transfer is in transit after dispatch');
select tests.eq((select dispatched_grams::bigint from public.hub_transfers where id = :'transfer_id'::uuid), 60000::bigint, 'dispatched grams recorded');

select tests.act_super();
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'kla'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'available'),
  40000::bigint,
  'source available reduced by dispatched amount'
);
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'kla'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'in_transit'),
  60000::bigint,
  'source in_transit holds dispatched amount'
);

-- Cannot dispatch twice.
select tests.act_as(3);
select tests.raises(
  format($$select public.dispatch_hub_transfer(%L::uuid)$$, :'transfer_id'),
  '%Only approved transfers%',
  'cannot dispatch twice'
);

-- Destination hub manager receives partially (50 kg of 60 kg).
select tests.act_as(4);
select public.receive_hub_transfer(:'transfer_id'::uuid, 50000, 'good', 'partial receipt');

select tests.eq((select status::text from public.hub_transfers where id = :'transfer_id'::uuid), 'partially_received', 'partial receipt leaves transfer partially received');
select tests.eq((select received_grams::bigint from public.hub_transfers where id = :'transfer_id'::uuid), 50000::bigint, 'received grams recorded');

select tests.act_super();
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'mbr'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'available'),
  50000::bigint,
  'destination has received stock as available'
);
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'kla'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'in_transit'),
  10000::bigint,
  'remaining 10 kg still in transit at source'
);

-- Two admins close the remaining 10 kg as a discrepancy: one proposes, the other confirms.
select tests.act_as(1);
select public.propose_hub_transfer_discrepancy(:'transfer_id'::uuid, '10 kg missing on arrival');
select tests.act_as(2);
select public.close_hub_transfer_discrepancy(:'transfer_id'::uuid, '10 kg missing on arrival');

select tests.eq((select status::text from public.hub_transfers where id = :'transfer_id'::uuid), 'received', 'discrepancy close marks transfer received (fully accounted for)');
select tests.eq((select discrepancy_grams::bigint from public.hub_transfers where id = :'transfer_id'::uuid), 10000::bigint, 'discrepancy grams recorded');

select tests.act_super();
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'kla'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'in_transit'),
  0::bigint,
  'no in_transit stock remains after discrepancy close'
);
select tests.eq(
  (select coalesce(sum(grams), 0)::bigint from public.lot_balances
    where hub_id = :'kla'::uuid and commodity_id = :'maize'::uuid and owner_kind = 'luba' and state = 'available'),
  40000::bigint,
  'source keeps undelivered stock'
);

-- Destination lot preserves lineage.
select tests.ok(
  exists (
    select 1 from public.stock_lots dl
    join public.stock_lots sl on sl.id = dl.parent_lot_id
    where dl.hub_id = :'mbr'::uuid and sl.hub_id = :'kla'::uuid and dl.accepted_grams = 50000
  ),
  'destination lot links back to source lot'
);

-- Read function.
select tests.act_as(3);
select tests.eq(
  (select count(*)::int from public.list_hub_transfers( :'kla'::uuid, null, 50) where id = :'transfer_id'::uuid),
  1,
  'source hub manager can list the transfer'
);

select tests.act_as(5);
select tests.eq(
  (select count(*)::int from public.list_hub_transfers( :'kla'::uuid, null, 50)),
  0,
  'plain investor cannot list hub transfers'
);


-- The same delivery moved to another hub is not a second delivery in the farmer report.
select tests.act_as(2);
select tests.eq((select lots_received from public.report_farmer_settlements(current_date - 1, current_date + 1)
                  where farmer_id = :'farmer'::uuid), 1::bigint, 'a transferred lot is not counted as a new delivery');
select tests.eq((select delivered_grams from public.report_farmer_settlements(current_date - 1, current_date + 1)
                  where farmer_id = :'farmer'::uuid), 100000::bigint, 'delivered grams are not doubled by a transfer');

-- Investor-owned and farmer-owned stock cannot be moved yet (cost basis and payables are per lot).
select tests.act_as(2);
select tests.raises(format($$select public.request_hub_transfer(gen_random_uuid(), %L::uuid, %L::uuid, 'MAIZE', 'investor', %L::uuid, 1, null, null)$$, :'kla', :'mbr', tests.uid(5)),
  '%Only Luba-owned%', 'investor-owned stock cannot be transferred');
select tests.raises(format($$select public.request_hub_transfer(gen_random_uuid(), %L::uuid, %L::uuid, 'MAIZE', 'farmer', %L::uuid, 1, null, null)$$, :'kla', :'mbr', :'farmer'),
  '%Only Luba-owned%', 'farmer consignment stock cannot be transferred');

-- Who may do what: each step belongs to one hub.
select tests.act_as(1);
select (public.request_hub_transfer(gen_random_uuid(), :'kla'::uuid, :'mbr'::uuid, 'maize', 'luba', null, 1, 'TR-ROLES', null)).id as roles_t \gset
select tests.act_as(2);
select public.approve_hub_transfer(:'roles_t'::uuid);
select tests.act_as(4);
select tests.raises(format($$select public.dispatch_hub_transfer(%L::uuid)$$, :'roles_t'), '%do not manage%', 'the destination manager cannot dispatch from the source hub');
select tests.act_as(3);
select tests.raises(format($$select public.receive_hub_transfer(%L::uuid, 1000)$$, :'roles_t'), '%do not manage%', 'the source manager cannot receive at the destination');
select tests.raises(format($$select public.close_hub_transfer_discrepancy(%L::uuid, 'x')$$, :'roles_t'), '%Only platform admins%', 'a hub manager cannot write off stock');
select tests.raises(format($$select public.approve_hub_transfer(%L::uuid)$$, :'roles_t'), '%Only platform admins%', 'a hub manager cannot approve');
select tests.act_as(3);
select (public.request_hub_transfer(gen_random_uuid(), :'kla'::uuid, :'mbr'::uuid, 'MAIZE', 'luba', null, 500, 'TR-BIG', null)).id as big_t \gset
select tests.act_as(2);
select public.approve_hub_transfer(:'big_t'::uuid);
select tests.act_as(3);
select tests.raises(format($$select public.dispatch_hub_transfer(%L::uuid)$$, :'big_t'), '%Not enough available stock%', 'dispatch refuses more than the hub holds');
select tests.act_super();
select tests.eq((select status::text from public.hub_transfers where id = :'big_t'::uuid), 'approved', 'a refused dispatch leaves the transfer approved');
select tests.eq((select coalesce(sum(grams), 0)::bigint from public.lot_balances
                  where hub_id = :'kla'::uuid and owner_kind = 'luba' and state = 'in_transit'), 0::bigint, 'a refused dispatch moves no stock');

select tests.act_super();
select tests.ok(tests.ledger_balanced(), 'the ledger still balances after transfers');

rollback;
