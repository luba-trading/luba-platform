import { formatUGX, parseAmount } from '../../lib/format'

/**
 * The settings an admin can change on the Settings screen, in the order they are shown.
 *
 * The limits here only let the form say "too high" before a round trip. The database
 * (`platform_settings` check constraints and `update_platform_settings()`) is the
 * authority, and its refusal is shown if the two ever disagree.
 *
 * Left out on purpose: `referral_bonus_ugx` has its own screen (Referrals), and
 * `opening_cost_recorded` belongs with recording opening costs, not with a form.
 */
/**
 * `percent` is stored as whole basis points (100 = 1%) so the database and the ledger stay
 * integer-only, but the admin types and reads it as a percentage. `min` and `max` are in
 * basis points, like the stored value.
 */
export type NumberUnit = 'ugx' | 'seconds' | 'minutes' | 'hours' | 'days' | 'grams' | 'percent' | 'count'

interface Base {
  key: string; label: string; help: string
  /** Shown in the review step when this change matters; see `cautionApplies`. */
  caution?: string
  /** 'on' / 'off' for a switch, or the choice value. Default: a switch turned off, any choice. */
  cautionWhen?: 'on' | 'off' | string
}
export interface SwitchField extends Base { kind: 'switch' }
export interface NumberField extends Base { kind: 'number'; unit: NumberUnit; min: number; max?: number }
export interface ChoiceField extends Base { kind: 'choice'; options: { value: string; label: string }[] }
export type SettingField = SwitchField | NumberField | ChoiceField

export interface SettingGroup { title: string; fields: SettingField[] }

export const settingGroups: SettingGroup[] = [
  { title: 'Trading', fields: [
    { key: 'buying_enabled', kind: 'switch', label: 'Buying open',
      help: 'Investors can buy produce from Luba.',
      caution: 'Stops new buy trades and new marketplace offers.' },
    { key: 'selling_enabled', kind: 'switch', label: 'Selling open',
      help: 'Investors can sell produce back.',
      caution: 'Stops new sales and new buy-back requests.' },
    { key: 'trade_fee_ugx', kind: 'number', unit: 'ugx', min: 0, label: 'Trade fee',
      help: 'Charged on every buy and sell.' },
    { key: 'min_trade_grams', kind: 'number', unit: 'grams', min: 1, label: 'Smallest trade',
      help: 'In grams: 1,000 is one kilogram.' },
    { key: 'quote_ttl_seconds', kind: 'number', unit: 'seconds', min: 10, max: 600, label: 'Quote lifetime',
      help: 'How long a price quote stays valid.' },
    { key: 'price_window_minutes', kind: 'number', unit: 'minutes', min: 0, max: 180, label: 'Price window',
      help: 'How old a published price may be before trading on it is refused.' },
  ] },
  { title: 'Deposits', fields: [
    { key: 'deposits_enabled', kind: 'switch', label: 'Mobile Money deposits open',
      help: 'Investors can start a Mobile Money deposit.',
      caution: 'Stops new deposits. Payments already on their way are still credited.' },
    { key: 'momo_deposit_min_ugx', kind: 'number', unit: 'ugx', min: 1, label: 'Smallest deposit', help: '' },
    { key: 'momo_deposit_max_ugx', kind: 'number', unit: 'ugx', min: 1, label: 'Largest single deposit', help: '' },
    { key: 'momo_deposit_intent_minutes', kind: 'number', unit: 'minutes', min: 5, max: 1440,
      label: 'Deposit validity', help: 'How long a started deposit shows as waiting.' },
  ] },
  { title: 'Withdrawals', fields: [
    { key: 'withdrawals_enabled', kind: 'switch', label: 'Withdrawals open',
      help: 'Investors can request a withdrawal.',
      caution: 'Stops new withdrawal requests.' },
    { key: 'withdrawal_fee_ugx', kind: 'number', unit: 'ugx', min: 0, label: 'Withdrawal fee', help: '' },
    { key: 'withdrawal_min_ugx', kind: 'number', unit: 'ugx', min: 1, label: 'Smallest withdrawal', help: '' },
    { key: 'withdrawal_max_ugx', kind: 'number', unit: 'ugx', min: 1, label: 'Largest withdrawal', help: '' },
    { key: 'withdrawal_second_approval_ugx', kind: 'number', unit: 'ugx', min: 1,
      label: 'Second approval from', help: 'A withdrawal this large needs a second admin to approve it.' },
    { key: 'payout_destination_cooldown_hours', kind: 'number', unit: 'hours', min: 0, max: 720,
      label: 'New destination wait', help: 'Before a newly saved payout destination can be used.' },
    { key: 'payout_destination_max', kind: 'number', unit: 'count', min: 1, max: 20,
      label: 'Destinations per investor', help: '' },
  ] },
  { title: 'Buy-back', fields: [
    { key: 'buybacks_enabled', kind: 'switch', label: 'Buy-back open',
      help: 'Investors can ask Luba to buy produce back.',
      caution: 'Stops new buy-back requests.' },
    { key: 'buyback_fee_bps', kind: 'number', unit: 'percent', min: 0, max: 1000, label: 'Buy-back fee',
      help: 'Up to 10%, with up to two decimals.' },
    { key: 'buyback_conditional_max_days', kind: 'number', unit: 'days', min: 1, max: 90,
      label: 'Conditional buy-back lasts', help: '' },
  ] },
  { title: 'Marketplace', fields: [
    { key: 'marketplace_enabled', kind: 'switch', label: 'Marketplace open',
      help: 'Investors can list produce and make offers.',
      caution: 'Stops new listings and new offers.' },
    { key: 'marketplace_fee_bps', kind: 'number', unit: 'percent', min: 0, max: 1000, label: 'Marketplace fee',
      help: 'Charged on each completed sale. Up to 10%, with up to two decimals.' },
    { key: 'marketplace_fee_payer', kind: 'choice', label: 'Who pays the marketplace fee',
      help: 'Applies to offers made from now on. Offers already waiting keep the arrangement they were made under.',
      options: [
        { value: 'buyer', label: 'The buyer, on top of the price' },
        { value: 'seller', label: 'The seller, taken from the price' },
      ] },
    { key: 'marketplace_listing_days', kind: 'number', unit: 'days', min: 1, max: 90,
      label: 'Listing lasts', help: '' },
  ] },
  { title: 'Storage and cost', fields: [
    { key: 'storage_charges_enabled', kind: 'switch', label: 'Storage loss charged',
      help: 'The daily job writes down held produce for storage loss.',
      caution: 'Starts the daily write-down. It still will not touch produce with no recorded cost until opening costs are recorded.',
      cautionWhen: 'on' },
    { key: 'storage_loss_bps_per_month', kind: 'number', unit: 'percent', min: 0, max: 1000,
      label: 'Storage loss per month', help: '' },
    { key: 'cost_release_policy', kind: 'choice', label: 'Produce with no recorded cost',
      help: 'What happens when produce with no recorded cost is sold, collected or written off.',
      caution: 'Provisional lets it through at zero cost, which overstates profit until real costs are recorded.',
      cautionWhen: 'provisional',
      options: [
        { value: 'strict', label: 'Refuse it' },
        { value: 'provisional', label: 'Let it through at zero cost and report it' },
      ] },
  ] },
  { title: 'Notifications', fields: [
    { key: 'notification_max_attempts', kind: 'number', unit: 'count', min: 1, max: 20,
      label: 'Delivery attempts', help: 'How many times a failed SMS or email is tried.' },
  ] },
]

export const allFields: SettingField[] = settingGroups.flatMap((g) => g.fields)

/** What a setting holds, as the form edits it: strings for typed input, booleans for switches. */
export type Draft = Record<string, string | boolean>
export type Stored = Record<string, number | boolean | string | null>

/** 250 → "2.5", 100 → "1", 10 → "0.1": basis points as the percentage an admin types. */
export const bpsToPercentText = (bps: number): string => {
  const t = (bps / 100).toFixed(2)
  return t.replace(/\.?0+$/, '')
}

/** "2.5" or "2.50%" → 250 basis points; null if negative, not a number or over two decimals. */
export const percentTextToBps = (s: string): number | null => {
  const t = s.replace(/[%\s]/g, '')
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null
  const bps = Math.round(Number(t) * 100)
  return Number.isSafeInteger(bps) ? bps : null
}

export const toDraft = (row: Stored): Draft => {
  const d: Draft = {}
  for (const f of allFields) {
    const v = row[f.key]
    d[f.key] = f.kind === 'switch' ? Boolean(v)
      : f.kind === 'number' && f.unit === 'percent' && typeof v === 'number' ? bpsToPercentText(v)
      : String(v ?? '')
  }
  return d
}

/** The value a draft entry means, or null when it is not a valid one. */
export const parseDraft = (f: SettingField, raw: string | boolean): number | boolean | string | null => {
  if (f.kind === 'switch') return Boolean(raw)
  if (f.kind === 'choice') return f.options.some((o) => o.value === raw) ? String(raw) : null
  const n = f.unit === 'percent' ? percentTextToBps(String(raw)) : parseAmount(String(raw))
  if (n === null || n < f.min || (f.max !== undefined && n > f.max)) return null
  return n
}

export const bpsAsPercent = (bps: number) => `${bpsToPercentText(bps)}%`

const unitWords: Record<Exclude<NumberUnit, 'ugx' | 'percent'>, string> = {
  seconds: 'seconds', minutes: 'minutes', hours: 'hours', days: 'days', grams: 'g', count: '',
}

/** A stored or drafted value, in the words an admin reads it in. */
export const describeValue = (f: SettingField, v: number | boolean | string | null): string => {
  if (v === null || v === undefined) return '—'
  if (f.kind === 'switch') return v ? 'On' : 'Off'
  if (f.kind === 'choice') return f.options.find((o) => o.value === v)?.label ?? String(v)
  const n = Number(v)
  if (f.unit === 'ugx') return formatUGX(n)
  if (f.unit === 'percent') return bpsAsPercent(n)
  return `${n.toLocaleString('en-US')} ${unitWords[f.unit]}`.trim()
}

/** Why a draft is not acceptable, per setting; empty when every entry is fine. */
export function problems(draft: Draft): Record<string, string> {
  const out: Record<string, string> = {}
  for (const f of allFields) {
    if (f.kind !== 'number') continue
    if (parseDraft(f, draft[f.key]) === null) {
      out[f.key] = f.unit === 'percent'
        ? `Enter a percentage from ${bpsToPercentText(f.min)} to ${bpsToPercentText(f.max ?? 10000)}, with up to two decimals.`
        : f.max !== undefined
        ? `Enter a whole number from ${f.min} to ${f.max}.`
        : f.min > 0 ? `Enter a whole number, ${f.min} or more.` : 'Enter a whole number.'
    }
  }
  const lt = (small: string, big: string, message: string) => {
    const a = parseAmount(String(draft[small])), b = parseAmount(String(draft[big]))
    if (a !== null && b !== null && a > b && !out[big]) out[big] = message
  }
  lt('momo_deposit_min_ugx', 'momo_deposit_max_ugx', 'The largest deposit cannot be below the smallest.')
  lt('withdrawal_min_ugx', 'withdrawal_max_ugx', 'The largest withdrawal cannot be below the smallest.')
  return out
}

export interface Change { field: SettingField; from: number | boolean | string | null; to: number | boolean | string }

/** Settings whose draft differs from what is stored, in display order. Assumes `problems` is empty. */
export function changesFrom(stored: Stored, draft: Draft): Change[] {
  const out: Change[] = []
  for (const f of allFields) {
    const to = parseDraft(f, draft[f.key])
    if (to !== null && to !== stored[f.key]) out.push({ field: f, from: stored[f.key] ?? null, to })
  }
  return out
}

/** Whether the review step should warn about this change. */
export const cautionApplies = (f: SettingField, to: number | boolean | string): boolean => {
  if (!f.caution) return false
  if (f.cautionWhen === undefined) return f.kind === 'switch' ? to === false : true
  if (f.cautionWhen === 'on') return to === true
  if (f.cautionWhen === 'off') return to === false
  return to === f.cautionWhen
}
