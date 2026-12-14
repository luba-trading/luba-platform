import { describe, expect, it } from 'vitest'
import {
  feeFromBps, formatKg, formatMsisdn, formatUGX, kgToGrams, parseAmount, parseKgToGrams, valueOf,
  valueOfNearest, withdrawalDestination,
} from './format'

describe('parseAmount', () => {
  it('reads whole shillings, ignoring commas and spaces', () => {
    expect(parseAmount('250,000')).toBe(250000)
    expect(parseAmount(' 1 000 ')).toBe(1000)
    expect(parseAmount('0')).toBe(0)
  })

  it.each(['', '12.5', '-5', '1e3', 'abc', '5 000.00', '+5'])('rejects %j', (input) => {
    expect(parseAmount(input)).toBeNull()
  })

  it('rejects a number too large to hold exactly', () => {
    expect(parseAmount('99999999999999999999')).toBeNull()
  })
})

describe('parseKgToGrams', () => {
  it('converts kilograms to whole grams', () => {
    expect(parseKgToGrams('12.5')).toBe(12500)
    expect(parseKgToGrams('1,250.5')).toBe(1250500)
    expect(parseKgToGrams('0.001')).toBe(1)
    expect(parseKgToGrams('7')).toBe(7000)
  })

  it.each(['', '-1', '0.0001', '1.2345', 'abc', '1e2', '.5'])('rejects %j', (input) => {
    expect(parseKgToGrams(input)).toBeNull()
  })

  it('is exact for every value a person can type to three decimals', () => {
    // Floating point makes some of these (e.g. 1.005 * 1000) land just under the
    // integer; a weight that is off by one gram is a ledger that never reconciles.
    for (let g = 0; g <= 100_000; g++) {
      const kg = (g / 1000).toFixed(3)
      expect(parseKgToGrams(kg), kg).toBe(g)
    }
  })
})

describe('kgToGrams', () => {
  it('rounds to the nearest gram', () => {
    expect(kgToGrams(12.5)).toBe(12500)
    expect(kgToGrams(1.005)).toBe(1005)
    expect(kgToGrams(0.0004)).toBe(0)
  })
})

describe('valueOf', () => {
  it('rounds down, never up', () => {
    expect(valueOf(1500, 1001)).toBe(1501) // 1501.5
    expect(valueOf(999, 1000)).toBe(999)
    expect(valueOf(1, 999)).toBe(0)
  })
})

describe('formatting', () => {
  it('formats UGX with grouping and no decimals', () => {
    expect(formatUGX(76000)).toBe('UGX 76,000')
    expect(formatUGX(0)).toBe('UGX 0')
    expect(formatUGX(null)).toBe('UGX 0')
    expect(formatUGX(undefined)).toBe('UGX 0')
  })

  it('formats weights in kilograms', () => {
    expect(formatKg(50000)).toBe('50 kg')
    expect(formatKg(12500)).toBe('12.5 kg')
    expect(formatKg(1)).toBe('0.001 kg')
    expect(formatKg(null)).toBe('0 kg')
  })

  it('formats a Ugandan mobile number and leaves anything else alone', () => {
    expect(formatMsisdn('256772123456')).toBe('0772 123 456')
    expect(formatMsisdn('0772123456')).toBe('0772123456')
    expect(formatMsisdn(null)).toBe('')
  })
})

describe('withdrawalDestination', () => {
  const blank = {
    momo_network: null, momo_number: null, bank_name: null, bank_account_name: null,
    bank_account_number: null,
  }

  it('describes Mobile Money by network', () => {
    expect(withdrawalDestination({ ...blank, method: 'mobile_money', momo_network: 'AIRTEL', momo_number: '256752000111' }))
      .toBe('Airtel Mobile Money · 0752 000 111')
    expect(withdrawalDestination({ ...blank, method: 'mobile_money', momo_network: 'MTN', momo_number: '256772000111' }))
      .toBe('MTN Mobile Money · 0772 000 111')
  })

  it('describes a bank account', () => {
    expect(withdrawalDestination({
      ...blank, method: 'bank', bank_name: 'Stanbic', bank_account_name: 'A Farmer', bank_account_number: '9030001',
    })).toBe('Stanbic · A Farmer · 9030001')
  })
})

describe('marketplace previews mirror make_listing_offer', () => {
  it('rounds the gross to the nearest shilling, where valueOf rounds down', () => {
    // 1,500 g at UGX 1,001/kg = 1,501.5: the server pays 1,502, valueOf says 1,501.
    expect(valueOfNearest(1500, 1001)).toBe(1502)
    expect(valueOf(1500, 1001)).toBe(1501)
    expect(valueOfNearest(50000, 1800)).toBe(90000)
  })

  it('takes the fee in basis points, rounding half up', () => {
    expect(feeFromBps(90000, 100)).toBe(900)   // the default 1%
    expect(feeFromBps(90000, 250)).toBe(2250)  // follows a changed setting
    expect(feeFromBps(150, 100)).toBe(2)       // 1.5 rounds up
    expect(feeFromBps(149, 100)).toBe(1)
    expect(feeFromBps(12345, 0)).toBe(0)       // fee switched off
  })
})
