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

/**
 * Value of a quantity at a per-kg price, rounded to the nearest shilling. Mirrors
 * `(_grams * _price_per_kg + 500) / 1000` in `make_listing_offer`, which the marketplace
 * uses instead of the round-down `valueOf`.
 */
export const valueOfNearest = (grams: number, pricePerKg: number) => Math.floor((grams * pricePerKg + 500) / 1000)

/**
 * Luba's fee on a gross amount, in whole shillings, for a fee in basis points. Mirrors
 * `(_gross * marketplace_fee_bps + 5000) / 10000` in `make_listing_offer`. The server is the
 * authority; this only previews what it will charge.
 */
export const feeFromBps = (gross: number, bps: number) => Math.floor((gross * bps + 5000) / 10000)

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

// ---------------------------------------------------------------------------
// Time. Luba's day is the Kampala day: prices publish at 09:00 and 21:00 EAT,
// collection slots are booked by Kampala date, and statements run on Kampala
// months. A device set to another time zone must not show a different day, so
// every date and time on screen is formatted in Africa/Kampala rather than in
// whatever zone the handset happens to be in.
// ---------------------------------------------------------------------------

const KAMPALA = 'Africa/Kampala'

const dayMonthYear = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: KAMPALA,
})
const dayMonthYearTime = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  hour12: false, timeZone: KAMPALA,
})
const clock = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit', minute: '2-digit', hour12: false, timeZone: KAMPALA,
})

/** A database timestamp (or a plain `YYYY-MM-DD`) as a Date; null if it is neither. */
const asDate = (value: string | Date | null | undefined): Date | null => {
  if (value === null || value === undefined) return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "12 Dec 2026" in Kampala. A plain date is taken as that day, as written. */
export const dateOnly = (value: string | Date | null | undefined) => {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return dayMonthYear.format(new Date(`${value}T12:00:00Z`))
  }
  const d = asDate(value)
  return d ? dayMonthYear.format(d) : '—'
}

/** "12 Dec 2026, 01:30" in Kampala. */
export const dateTime = (value: string | Date | null | undefined) => {
  const d = asDate(value)
  return d ? dayMonthYearTime.format(d) : '—'
}

/** "01:30" in Kampala — for the "as at" line where the day is already stated. */
export const timeOnly = (value: string | Date | null | undefined) => {
  const d = asDate(value)
  return d ? clock.format(d) : '—'
}
