-- These older actions let one person move money, settle an advance or remove stock,
-- skipping the second approval. The approval functions still use them internally
-- (they run as the owner); signed-in users can no longer call them directly.
do $$
declare
  _f regprocedure;
begin
  for _f in
    select oid::regprocedure from pg_proc
     where pronamespace = 'public'::regnamespace
       and proname in ('record_consignment_advance', 'record_outright_credit', 'pay_farmer_obligation', 'recover_consignment_advance', 'post_exceptional_loss')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', _f);
  end loop;
end;
$$;
