const ugx = new Intl.NumberFormat('en-UG', { maximumFractionDigits: 0 })

/** UGX whole shillings → "UGX 76,000" */
export const formatUGX = (amount: number | null | undefined) => `UGX ${ugx.format(amount ?? 0)}`

/** grams (bigint in DB) → "50 kg" / "12.5 kg" */
export const formatKg = (grams: number | null | undefined) => {
  const kg = (grams ?? 0) / 1000
  return `${kg.toLocaleString('en-UG', { maximumFractionDigits: 3 })} kg`
}

export const kgToGrams = (kg: number) => Math.round(kg * 1000)

/** Value of a holding at a per-kg price, rounded down (what a sale would pay before fees). */
export const valueOf = (grams: number, pricePerKg: number) => Math.floor((grams * pricePerKg) / 1000)

/** "256772123456" → "0772 123 456" */
export const formatMsisdn = (msisdn: string | null | undefined) =>
  msisdn && /^2567\d{8}$/.test(msisdn) ? `0${msisdn.slice(3, 6)} ${msisdn.slice(6, 9)} ${msisdn.slice(9)}` : msisdn ?? ''

/** Where a withdrawal is paid to, on one line. Also fits a saved payout destination. */
export const withdrawalDestination = (w: {
  method: 'mobile_money' | 'bank'; momo_network: string | null; momo_number: string | null
  bank_name: string | null; bank_account_name: string | null; bank_account_number: string | null
}) => w.method === 'mobile_money'
  ? `${w.momo_network === 'AIRTEL' ? 'Airtel' : 'MTN'} Mobile Money · ${formatMsisdn(w.momo_number)}`
  : `${w.bank_name} · ${w.bank_account_name} · ${w.bank_account_number}`

/**
 * "250,000" → 250000 shillings; null for anything that is not a whole number of
 * shillings. Deliberately not `parseKgToGrams`: an amount is not a weight, and
 * multiplying one by a thousand is exactly the mistake this guards against.
 */
export const parseAmount = (s: string): number | null => {
  const t = s.replace(/[,\s]/g, '')
  if (!/^\d+$/.test(t)) return null
  const n = Number(t)
  return Number.isSafeInteger(n) ? n : null
}

/** "12.5" → 12500 grams; null if empty, negative or more than 3 decimals. */
export const parseKgToGrams = (s: string): number | null => {
  const t = s.replace(/[,\s]/g, '')
  if (!/^\d+(\.\d{1,3})?$/.test(t)) return null
  const g = Math.round(Number(t) * 1000)
  return Number.isSafeInteger(g) ? g : null
}
