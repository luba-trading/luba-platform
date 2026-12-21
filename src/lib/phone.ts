import { formatMsisdn } from './format'

/**
 * A phone number as the database stores it: digits with the country code and no '+'
 * (256772123456). Local Ugandan numbers (0772…, 772…) get 256. Returns null when the number is
 * not valid. The same rules as `submit_kyc()` and `update_my_phone()`, which are the authority:
 * this only lets the form say so before a round trip.
 */
export function normalisePhone(v: string): string | null {
  let d = v.replace(/\D/g, '')
  if (/^07\d{8}$/.test(d)) d = `256${d.slice(1)}`
  else if (/^7\d{8}$/.test(d)) d = `256${d}`
  if (!/^[1-9]\d{8,14}$/.test(d)) return null
  if (d.startsWith('256') && d.length !== 12) return null
  return d
}

/** A stored number the way a person reads it: 0772 123 456 for Uganda, +country-code form otherwise. */
export const displayPhone = (stored: string | null | undefined): string =>
  !stored ? '' : /^2567\d{8}$/.test(stored) ? formatMsisdn(stored) : `+${stored}`
