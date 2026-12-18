/**
 * What to call a marketplace ledger entry. The database records one `market_trade`
 * entry for both people, so the investor's side is read from the sign of what moved
 * in their own wallet: money out is a purchase, money in is a sale.
 */
export function marketTradeLabel(amountUgx: number): string {
  return amountUgx < 0 ? 'Bought on the marketplace' : 'Sold on the marketplace'
}
