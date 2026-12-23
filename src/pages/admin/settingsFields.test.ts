import { describe, expect, it } from 'vitest'
import {
  allFields, bpsAsPercent, bpsToPercentText, cautionApplies, changesFrom, describeValue, parseDraft, percentTextToBps, problems, settingGroups, toDraft,
  type Stored,
} from './settingsFields'

const stored: Stored = {
  buying_enabled: true, selling_enabled: true, trade_fee_ugx: 1000, min_trade_grams: 1000,
  quote_ttl_seconds: 60, price_window_minutes: 30, deposits_enabled: true, momo_deposit_min_ugx: 1000,
  momo_deposit_max_ugx: 5_000_000, momo_deposit_intent_minutes: 60, withdrawals_enabled: true,
  withdrawal_fee_ugx: 0, withdrawal_min_ugx: 5000, withdrawal_max_ugx: 5_000_000,
  withdrawal_second_approval_ugx: 1_000_000, payout_destination_cooldown_hours: 24, payout_destination_max: 5,
  buybacks_enabled: true, buyback_fee_bps: 0, buyback_conditional_max_days: 14, marketplace_enabled: true,
  marketplace_fee_bps: 100, marketplace_fee_payer: 'buyer', marketplace_listing_days: 14, storage_charges_enabled: false,
  storage_loss_bps_per_month: 10, cost_release_policy: 'strict', notification_max_attempts: 5,
}
const field = (key: string) => allFields.find((f) => f.key === key)!

describe('settings fields', () => {
  it('lists every setting once, and never the two that live elsewhere', () => {
    const keys = allFields.map((f) => f.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).not.toContain('referral_bonus_ugx')
    expect(keys).not.toContain('opening_cost_recorded')
    expect(settingGroups.length).toBeGreaterThan(0)
  })

  it('offers exactly the settings supabase/tests/49_settings_screen_contract.sql checks against the database', () => {
    expect(allFields.map((f) => f.key).sort()).toEqual([
    'buyback_conditional_max_days',
    'buyback_fee_bps',
    'buybacks_enabled',
    'buying_enabled',
    'cost_release_policy',
    'deposits_enabled',
    'marketplace_enabled',
    'marketplace_fee_bps',
    'marketplace_fee_payer',
    'marketplace_listing_days',
    'min_trade_grams',
    'momo_deposit_intent_minutes',
    'momo_deposit_max_ugx',
    'momo_deposit_min_ugx',
    'notification_max_attempts',
    'payout_destination_cooldown_hours',
    'payout_destination_max',
    'price_window_minutes',
    'quote_ttl_seconds',
    'selling_enabled',
    'storage_charges_enabled',
    'storage_loss_bps_per_month',
    'trade_fee_ugx',
    'withdrawal_fee_ugx',
    'withdrawal_max_ugx',
    'withdrawal_min_ugx',
    'withdrawal_second_approval_ugx',
    'withdrawals_enabled',
    ])
  })

  it('has a stored value for every field, so none is silently blank on screen', () => {
    for (const f of allFields) expect(stored, f.key).toHaveProperty(f.key)
  })

  it('turns a stored row into a draft with strings for numbers and booleans for switches', () => {
    const d = toDraft(stored)
    expect(d.trade_fee_ugx).toBe('1000')
    expect(d.buying_enabled).toBe(true)
    expect(d.cost_release_policy).toBe('strict')
  })

  it('accepts commas and refuses anything outside a limit', () => {
    expect(parseDraft(field('momo_deposit_max_ugx'), '5,000,000')).toBe(5_000_000)
    expect(parseDraft(field('quote_ttl_seconds'), '9')).toBeNull()
    expect(parseDraft(field('quote_ttl_seconds'), '601')).toBeNull()
    expect(parseDraft(field('quote_ttl_seconds'), '600')).toBe(600)
    expect(parseDraft(field('withdrawal_fee_ugx'), '0')).toBe(0)
    expect(parseDraft(field('min_trade_grams'), '0')).toBeNull()
    expect(parseDraft(field('trade_fee_ugx'), '12.5')).toBeNull()
    expect(parseDraft(field('trade_fee_ugx'), '')).toBeNull()
    expect(parseDraft(field('cost_release_policy'), 'anything')).toBeNull()
  })

  it('finds nothing wrong with the settings as stored', () => {
    expect(problems(toDraft(stored))).toEqual({})
  })

  it('says which setting is wrong', () => {
    const p = problems({ ...toDraft(stored), quote_ttl_seconds: '5', trade_fee_ugx: 'abc' })
    expect(p.quote_ttl_seconds).toBe('Enter a whole number from 10 to 600.')
    expect(p.trade_fee_ugx).toBe('Enter a whole number.')
  })

  it('refuses a smallest amount above the largest, for deposits and withdrawals', () => {
    const p = problems({
      ...toDraft(stored), momo_deposit_min_ugx: '9,000,000', withdrawal_min_ugx: '6,000,000',
    })
    expect(p.momo_deposit_max_ugx).toBe('The largest deposit cannot be below the smallest.')
    expect(p.withdrawal_max_ugx).toBe('The largest withdrawal cannot be below the smallest.')
  })

  it('lists only what changed, from and to', () => {
    const d = { ...toDraft(stored), trade_fee_ugx: '1,500', deposits_enabled: false }
    const c = changesFrom(stored, d)
    expect(c.map((x) => [x.field.key, x.from, x.to])).toEqual([
      ['trade_fee_ugx', 1000, 1500],
      ['deposits_enabled', true, false],
    ])
  })

  it('reports no change when a value is retyped the same way', () => {
    expect(changesFrom(stored, { ...toDraft(stored), trade_fee_ugx: '1,000' })).toEqual([])
  })

  it('describes values the way an admin reads them', () => {
    expect(describeValue(field('trade_fee_ugx'), 1500)).toBe('UGX 1,500')
    expect(describeValue(field('marketplace_fee_bps'), 150)).toBe('1.5%')
    expect(describeValue(field('quote_ttl_seconds'), 60)).toBe('60 seconds')
    expect(describeValue(field('min_trade_grams'), 1000)).toBe('1,000 g')
    expect(describeValue(field('payout_destination_max'), 5)).toBe('5')
    expect(describeValue(field('buying_enabled'), false)).toBe('Off')
    expect(describeValue(field('cost_release_policy'), 'provisional')).toMatch(/zero cost/)
    expect(bpsAsPercent(1000)).toBe('10%')
    expect(bpsAsPercent(10)).toBe('0.1%')
  })

  it('turns percentages into whole basis points and back without drift', () => {
    expect(percentTextToBps('1')).toBe(100)
    expect(percentTextToBps('2.5')).toBe(250)
    expect(percentTextToBps('0.29')).toBe(29)
    expect(percentTextToBps('1.5%')).toBe(150)
    for (const bad of ['', '-1', '1.255', 'abc', '1,5']) expect(percentTextToBps(bad)).toBeNull()
    for (const bps of [0, 1, 10, 29, 100, 250, 999, 1000]) expect(percentTextToBps(bpsToPercentText(bps))).toBe(bps)
    expect(toDraft(stored).marketplace_fee_bps).toBe('1')
    expect(parseDraft(field('marketplace_fee_bps'), '2.5')).toBe(250)
  })

  it('warns when a switch is turned off, not when it is turned on', () => {
    expect(cautionApplies(field('withdrawals_enabled'), false)).toBe(true)
    expect(cautionApplies(field('withdrawals_enabled'), true)).toBe(false)
  })

  it('warns about the cost policy only for the loose option, and about storage loss only when starting it', () => {
    expect(cautionApplies(field('cost_release_policy'), 'provisional')).toBe(true)
    expect(cautionApplies(field('cost_release_policy'), 'strict')).toBe(false)
    expect(cautionApplies(field('storage_charges_enabled'), true)).toBe(true)
    expect(cautionApplies(field('storage_charges_enabled'), false)).toBe(false)
  })

  it('never warns about a plain number', () => {
    expect(cautionApplies(field('trade_fee_ugx'), 5000)).toBe(false)
  })
})
