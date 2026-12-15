-- Buy-back matches and marketplace listings expire in the database, but nothing ever called the
-- expiry functions, so reserved produce stayed reserved after its deadline. Both are idempotent and
-- skip rows another run holds, so an overlapping run is harmless. The first run settles any backlog.
-- (The comment in 20261211242100_buyback.sql saying this was scheduled was wrong.)

-- Unfunded buy-back matches past their deadline release their stock: every 5 minutes
do $$
begin
  begin
    perform cron.unschedule('luba-buyback-expiry');
  exception when others then
    null;
  end;
  perform cron.schedule('luba-buyback-expiry', '*/5 * * * *', 'select public.expire_buyback_matches();');
end $$;

-- Marketplace listings past their deadline release their stock: every 5 minutes
do $$
begin
  begin
    perform cron.unschedule('luba-listing-expiry');
  exception when others then
    null;
  end;
  perform cron.schedule('luba-listing-expiry', '*/5 * * * *', 'select public.expire_listings();');
end $$;

