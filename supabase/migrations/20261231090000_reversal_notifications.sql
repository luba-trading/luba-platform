-- Tell the people affected when a fee refund or trade reversal is approved.
create function public._notify_reversal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  _o public.listing_offers;
  _payer uuid;
  _u uuid;
begin
  if not (old.status = 'pending' and new.status = 'approved') then return new; end if;

  if new.kind = 'buyback_fee' then
    select q.investor_id into _payer from public.buyback_matches m
      join public.buyback_requests q on q.id = m.request_id where m.id = new.target_id;
  else
    select * into _o from public.listing_offers where id = new.target_id;
    _payer := case when _o.total_ugx > _o.gross_ugx then _o.buyer_id else _o.seller_id end;
  end if;

  if new.kind = 'marketplace_trade' then
    foreach _u in array array[_o.buyer_id, _o.seller_id] loop
      perform public.enqueue_notification(_u, 'trade_reversed',
        jsonb_build_object('grams', _o.grams, 'reason', new.reason,
                           'receipt_ref', public.receipt_ref(_o.journal_entry_id)),
        'reversal:' || new.id::text || ':' || _u::text);
    end loop;
  else
    perform public.enqueue_notification(_payer, 'fee_refunded',
      jsonb_build_object('amount_ugx', new.amount_ugx), 'reversal:' || new.id::text || ':refund');
  end if;
  return new;
end;
$$;
revoke execute on function public._notify_reversal() from public, anon, authenticated;
create trigger trg_notify_reversal after update on public.reversal_requests
  for each row execute function public._notify_reversal();
