-- Mobile Money deposits: an intent the investor starts, and a callback that either
-- matches it or lands in a queue somebody can work.
begin;

select tests.make_user(1, 'platform_admin');
select tests.make_user(2);
select tests.make_user(3);
select tests.make_user(4);
select tests.approve_kyc(2);
select tests.approve_kyc(3);
select tests.approve_kyc(4);

-- ---------------------------------------------------------------------
-- 1. Starting a deposit
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 50000, 'MTN', '0772123456') as d1 \gset
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d1'::uuid),
  'awaiting_payment', 'the deposit waits for the money');
select tests.eq((select momo_number from public.momo_deposit_intents where id = :'d1'::uuid),
  '256772123456', 'the number is normalised to the form the rest of the schema stores');
select tests.ok((select reference ~ '^LB[0-9]{6}[0-9]{5}$' from public.momo_deposit_intents where id = :'d1'::uuid),
  'and the investor is given a short reference to quote');

select tests.eq(
  (select public.initiate_momo_deposit(d.client_request_id, 50000, 'MTN', '0772123456')
     from public.momo_deposit_intents d where d.id = :'d1'::uuid),
  :'d1'::uuid, 'asking twice with the same request id returns the same deposit');

select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 50000, 'MTN', '0772123456')$$,
  '%already have a deposit waiting%', 'a second outstanding deposit is refused, so nobody pays twice');

select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 500, 'MTN', '0772123456')$$,
  '%smallest deposit is 1000%', 'a deposit below the minimum is refused');

select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 9000000, 'MTN', '0772123456')$$,
  '%largest single deposit%', 'and so is one above the single-deposit ceiling');

select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 50000, 'MTN', '12345')$$,
  '%not a Ugandan Mobile Money number%', 'a nonsense number is refused');

select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 50000, 'VODAFONE', '0772123456')$$,
  '%Choose MTN or Airtel%', 'only the two networks that exist here are accepted');

-- Every Ugandan mobile number starts 2567, so the network cannot be told from the
-- prefix. An earlier check tried, and refused every Airtel number.
select tests.act_as(4);
select public.initiate_momo_deposit(gen_random_uuid(), 50000, 'AIRTEL', '0752123456') as dair \gset
select tests.eq((select momo_number from public.momo_deposit_intents where id = :'dair'::uuid),
  '256752123456', 'an Airtel number can start a deposit as Airtel');
select public.cancel_momo_deposit(:'dair'::uuid);
select tests.act_as(2);

-- ---------------------------------------------------------------------
-- 2. The callback arrives and matches
-- ---------------------------------------------------------------------
select tests.act_super();
-- Captured, then compared: the reference has to be read before the callback closes
-- the deposit, and the expected value before the callback rewrites journal_entry_id.
select (select reference from public.momo_deposit_intents where id = :'d1'::uuid) as ref1 \gset
select public.reconcile_momo_deposit(
  'MTN', 'MP240001', 50000, '256772123456', 'AMINA NAKATA', :'ref1') as credit1 \gset
select tests.ok(:'credit1'::uuid is not null, 'a callback quoting the reference credits the wallet');

select tests.eq((select status::text from public.momo_deposit_intents where id = :'d1'::uuid),
  'paid', 'and closes the deposit');
select tests.eq((select tests.balance(2))::bigint, 50000::bigint, 'the money reached the wallet');
select tests.eq((select count(*) from public.unmatched_momo_deposits)::int, 0,
  'nothing was parked as unmatched');

-- The provider retries. Same entry, no second credit.
select public.reconcile_momo_deposit(
  'MTN', 'MP240001', 50000, '256772123456', 'AMINA NAKATA', null) as credit1b \gset
select tests.eq(:'credit1b'::uuid, :'credit1'::uuid, 'a retried callback returns the same entry');
select tests.eq((select tests.balance(2))::bigint, 50000::bigint, 'and does not pay twice');

-- ---------------------------------------------------------------------
-- 3. Matching by number when the reference was not quoted
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 30000, 'MTN', '0772123456') as d2 \gset
select tests.act_super();
select public.reconcile_momo_deposit('MTN', 'MP240002', 30000, '256772123456', null, null);
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d2'::uuid),
  'paid', 'one deposit waiting from that number is matched without the reference');

-- ---------------------------------------------------------------------
-- 4. What does not match, and why
-- ---------------------------------------------------------------------
select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 20000, 'MTN', '0772123456') as d3 \gset
select tests.act_super();

-- Wrong amount: the money is real but it is not what was asked for.
select tests.eq((select public.reconcile_momo_deposit('MTN', 'MP240003', 25000, '256772123456', null,
    (select reference from public.momo_deposit_intents where id = :'d3'::uuid)))::text, null,
  'an amount that does not match is not credited');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240003'),
  (select format('Deposit %s was for %s but %s arrived',
                 reference, 20000, 25000) from public.momo_deposit_intents where id = :'d3'::uuid),
  'and the queue says exactly what was expected against what arrived');
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d3'::uuid),
  'awaiting_payment', 'the deposit stays open, because the money was the wrong size');

-- A reference nobody recognises.
-- Coalesced to 'none' because psql drops a variable whose value is NULL.
select coalesce(public.reconcile_momo_deposit(
    'MTN', 'MP240004', 10000, null, null, 'LB00000099999')::text, 'none') as stray1 \gset
select tests.ok(:'stray1' = 'none', 'an unknown reference is not credited to a guess');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240004'),
  'Quoted reference LB00000099999 does not match a deposit waiting for payment',
  'and the queue says which reference was quoted');

-- A payer nobody knows.
select public.reconcile_momo_deposit('MTN', 'MP240005', 15000, '256700000001', null, null);
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240005'),
  'No deposit waiting from 256700000001', 'a stranger''s money is recorded, not dropped');
select tests.eq((select status::text from public.unmatched_momo_deposits where provider_reference = 'MP240005'),
  'open', 'and it sits open until somebody places it');

-- One deposit from that number: still safe to credit.
select tests.act_as(2);
select public.cancel_momo_deposit(:'d3'::uuid);
select public.initiate_momo_deposit(gen_random_uuid(), 20000, 'MTN', '0772123456') as d4 \gset
select tests.act_super();
select public.reconcile_momo_deposit('MTN', 'MP240006', 20000, '256772123456', null, null);
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d4'::uuid),
  'paid', 'one open deposit from that number is matched');

-- Two people pay from the same number, both deposits open: guessing would credit the
-- wrong person, so the money is parked with an explanation instead.
select tests.act_as(3);
select public.initiate_momo_deposit(gen_random_uuid(), 12000, 'MTN', '0772123456') as d5 \gset
select tests.act_as(4);
select public.initiate_momo_deposit(gen_random_uuid(), 14000, 'MTN', '0772123456') as d6 \gset
select tests.act_super();
select public.reconcile_momo_deposit('MTN', 'MP240007', 12000, '256772123456', null, null);
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240007'),
  '256772123456 has 2 deposits waiting; the reference was not quoted',
  'two open deposits from one number are not guessed between');
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d5'::uuid),
  'awaiting_payment', 'and both deposits are left alone');

-- ---------------------------------------------------------------------
-- 5. Placing unmatched money
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.raises(format($$select public.resolve_unmatched_deposit(%L::uuid, tests.uid(3), 'mine')$$,
    (select id from public.unmatched_momo_deposits where provider_reference = 'MP240005')),
  '%Only platform admins%', 'an investor cannot place unmatched money, not even their own');

select tests.act_as(1);
select tests.raises(format($$select public.resolve_unmatched_deposit(%L::uuid, tests.uid(3), '')$$,
    (select id from public.unmatched_momo_deposits where provider_reference = 'MP240005')),
  '%Say where this money came from%', 'placing money requires a written reason');

-- An admin cannot place money into their own wallet.
select tests.raises(format($$select public.resolve_unmatched_deposit(%L::uuid, tests.uid(1), 'for me')$$,
    (select id from public.unmatched_momo_deposits where provider_reference = 'MP240005')),
  '%own wallet%', 'an admin cannot place unmatched money into their own wallet');

-- Credit it to the investor it turned out to belong to.
select public.resolve_unmatched_deposit(
  (select id from public.unmatched_momo_deposits where provider_reference = 'MP240005'),
  tests.uid(3), 'Payer called in; matched by hand to investor 3') as u1 \gset
select tests.act_super();
select tests.eq((select tests.balance(3))::bigint, 15000::bigint,
  'the money reached the investor an admin chose');
select tests.eq((select status::text from public.unmatched_momo_deposits where provider_reference = 'MP240005'),
  'resolved', 'and the queue row is resolved');
select tests.eq((select coalesce(sum(debit),0) from public.journal_lines where entry_id = :'u1'::uuid)::bigint,
  (select coalesce(sum(credit),0) from public.journal_lines where entry_id = :'u1'::uuid)::bigint,
  'with a balanced entry');

-- The same placement repeated returns the same entry rather than paying twice.
select tests.act_as(1);
select tests.eq((select public.resolve_unmatched_deposit(
    (select id from public.unmatched_momo_deposits where provider_reference = 'MP240005'),
    tests.uid(3), 'again') )::text, :'u1', 'resolving twice is a no-op');
select tests.act_super();
select tests.eq((select tests.balance(3))::bigint, 15000::bigint, 'and does not pay twice');

-- No home for it: parked in suspense so the aggregator balance still agrees.
select tests.act_as(1);
select public.resolve_unmatched_deposit(
  (select id from public.unmatched_momo_deposits where provider_reference = 'MP240004'),
  null, 'Nobody claimed it; refunding through the aggregator') as u2 \gset
select tests.act_super();
-- The cash is at the aggregator but was never in the ledger, so parking it records
-- it: a debit to clearing (what the aggregator holds) and a credit to suspense
-- (money held for someone else until the refund goes out).
select tests.eq((select l.debit from public.journal_lines l
  where l.entry_id = (select journal_entry_id from public.unmatched_momo_deposits
                       where provider_reference = 'MP240004')
    and l.account_id = public._system_account('momo_clearing'::public.money_account_type))::bigint,
  10000::bigint, 'unclaimed money is debited to clearing, so clearing matches the aggregator');
select tests.eq((select l.credit from public.journal_lines l
  where l.entry_id = (select journal_entry_id from public.unmatched_momo_deposits
                       where provider_reference = 'MP240004')
    and l.account_id = public._system_account('suspense'::public.money_account_type))::bigint,
  10000::bigint, 'and credited to suspense, so the books show it is held for someone else');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240004'),
  'Quoted reference LB00000099999 does not match a deposit waiting for payment',
  'the original reason is kept as history');

-- ---------------------------------------------------------------------
-- 6. Expiry
-- ---------------------------------------------------------------------
select tests.act_as(3);
select public.cancel_momo_deposit(:'d5'::uuid);
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d5'::uuid),
  'cancelled', 'an investor can cancel a deposit they have not paid');

select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 11000, 'MTN', '0772123456') as d6 \gset
select tests.act_super();
update public.momo_deposit_intents set expires_at = now() - interval '1 hour' where id = :'d6'::uuid;
select tests.eq((select public.expire_momo_deposit_intents())::int >= 1, true, 'expiry closes the stale deposit');
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d6'::uuid),
  'expired', 'it is expired rather than left waiting forever');

-- A correct payment that arrives after the deposit's time is credited: the hosted
-- payment page can outlive our window, and a top-up has no price to go stale.
select tests.act_super();
select (select tests.balance(2))::bigint as before6 \gset
select public.reconcile_momo_deposit('MTN', 'MP240009', 11000, '256772123456', null,
  (select reference from public.momo_deposit_intents where id = :'d6'::uuid)) as late6 \gset
select tests.ok(:'late6'::uuid is not null, 'an exact payment after the deposit expired is credited');
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d6'::uuid),
  'paid', 'and the expired deposit is closed as paid');
select tests.eq((select tests.balance(2))::bigint, :'before6'::bigint + 11000, 'the money reached the wallet');
select tests.eq((select count(*) from public.unmatched_momo_deposits where provider_reference = 'MP240009')::int, 0,
  'and nothing was parked for an admin');
select tests.eq(
  (select public.reconcile_momo_deposit('MTN', 'MP240009', 11000, '256772123456', null,
     (select reference from public.momo_deposit_intents where id = :'d6'::uuid))),
  :'late6'::uuid, 'the same late callback arriving again returns the same entry');
select tests.eq((select tests.balance(2))::bigint, :'before6'::bigint + 11000, 'and does not pay twice');

-- Expiry is not the sweeper either: the same holds when the job that marks a deposit
-- expired has not run yet.
select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 9000, 'MTN', '0772123456') as d7 \gset
select tests.act_super();
update public.momo_deposit_intents set expires_at = now() - interval '2 hours' where id = :'d7'::uuid;
select public.reconcile_momo_deposit('MTN', 'MP240010', 9000, '256772123456', null,
    (select reference from public.momo_deposit_intents where id = :'d7'::uuid)) as late7 \gset
select tests.ok(:'late7'::uuid is not null, 'a late exact payment is credited before the sweeper has run');
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d7'::uuid),
  'paid', 'and closes that deposit');

-- Lateness alone is never the reason money goes to the queue. Everything else still is.
select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 7000, 'MTN', '0772123456') as d8 \gset
select tests.act_super();
update public.momo_deposit_intents set expires_at = now() - interval '3 hours' where id = :'d8'::uuid;
select coalesce(public.reconcile_momo_deposit('MTN', 'MP240012', 8000, '256772123456', null,
    (select reference from public.momo_deposit_intents where id = :'d8'::uuid))::text, 'none') as wrong8 \gset
select tests.ok(:'wrong8' = 'none', 'a late payment of the wrong amount is not credited');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240012'),
  'Deposit ' || (select reference from public.momo_deposit_intents where id = :'d8'::uuid)
    || ' was for 7000 but 8000 arrived',
  'and the queue says the amount was wrong, not that it was late');
select tests.eq((select status::text from public.momo_deposit_intents where id = :'d8'::uuid),
  'awaiting_payment', 'and the deposit is left as it was');

-- A number alone does not revive an expired deposit. Investor 5 has no other deposit,
-- so nothing else could be the match.
select tests.act_super();
select tests.make_user(5);
select tests.approve_kyc(5);
select tests.act_as(5);
select public.initiate_momo_deposit(gen_random_uuid(), 5000, 'AIRTEL', '0701000555') as d8b \gset
select tests.act_super();
update public.momo_deposit_intents set expires_at = now() - interval '3 hours' where id = :'d8b'::uuid;
select coalesce(public.reconcile_momo_deposit('AIRTEL', 'MP240013', 5000, '256701000555', null, null)::text, 'none') as nonum \gset
select tests.ok(:'nonum' = 'none',
  'a late payment with no reference is not matched to an expired deposit by number alone');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240013'),
  'No deposit waiting from 256701000555', 'and the queue says nothing was waiting');

select tests.act_as(2);
select public.initiate_momo_deposit(gen_random_uuid(), 6000, 'MTN', '0772123456') as d9 \gset
select public.cancel_momo_deposit(:'d9'::uuid);
select tests.act_super();
select coalesce(public.reconcile_momo_deposit('MTN', 'MP240014', 6000, '256772123456', null,
    (select reference from public.momo_deposit_intents where id = :'d9'::uuid))::text, 'none') as canc9 \gset
select tests.ok(:'canc9' = 'none', 'a payment for a cancelled deposit is not credited, however soon it arrives');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240014'),
  'Deposit ' || (select reference from public.momo_deposit_intents where id = :'d9'::uuid)
    || ' was cancelled by the investor',
  'and the queue says it was cancelled');

-- A second payment quoting a deposit that is already paid is not credited twice.
select coalesce(public.reconcile_momo_deposit('MTN', 'MP240011', 50000, '256772123456', null,
    (select reference from public.momo_deposit_intents where id = :'d1'::uuid))::text, 'none') as dup1 \gset
select tests.ok(:'dup1' = 'none', 'a second payment quoting a paid deposit is not credited');
select tests.eq((select reason from public.unmatched_momo_deposits where provider_reference = 'MP240011'),
  'Deposit ' || (select reference from public.momo_deposit_intents where id = :'d1'::uuid) || ' was already paid',
  'and the queue says it was already paid');

-- ---------------------------------------------------------------------
-- 7. Who sees what, and the switch
-- ---------------------------------------------------------------------
select tests.act_as(3);
select tests.eq((select count(*) from public.get_my_momo_deposits())::int, 1,
  'an investor sees only their own deposits');
select tests.eq((select count(*) from public.momo_deposit_intents)::int, 1,
  'and the table itself shows them nothing else');
select tests.raises($$select * from public.list_unmatched_deposits()$$,
  '%Not allowed%', 'and cannot see the unmatched queue, which holds other people''s numbers');

select tests.act_as(1);
select tests.raises($$select public.update_platform_settings('{"momo_deposit_min_ugx": 6000000}'::jsonb, 'typo')$$,
  '%momo_deposit_min_le_max%', 'the smallest deposit cannot be set above the largest');
select public.update_platform_settings('{"deposits_enabled": false}'::jsonb, 'pausing deposits');
select tests.act_as(2);
select tests.raises($$select public.initiate_momo_deposit(gen_random_uuid(), 20000, 'MTN', '0772123456')$$,
  '%not available%', 'the switch stops new deposits');

select tests.act_super();
select tests.eq((select tests.ledger_balanced()), true, 'and every posting above still balances');

rollback;