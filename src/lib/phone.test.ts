import { describe, expect, it } from 'vitest'
import { displayPhone, normalisePhone } from './phone'

describe('normalisePhone', () => {
  it('gives a Ugandan number its country code however it is written', () => {
    for (const v of ['0772 123 456', '+256 772 123 456', '772123456', '0772-123-456', '256772123456']) {
      expect(normalisePhone(v), v).toBe('256772123456')
    }
  })
  it('keeps another country\'s number as it is', () => {
    expect(normalisePhone('+44 7700 900123')).toBe('447700900123')
  })
  it('refuses what is not a number', () => {
    for (const v of ['', 'abc', '12345', '+256 772 12', '0000000000', '+256 772 123 4567']) {
      expect(normalisePhone(v), v).toBeNull()
    }
  })
})

describe('displayPhone', () => {
  it('reads a Ugandan number in local form and others with a plus', () => {
    expect(displayPhone('256772123456')).toBe('0772 123 456')
    expect(displayPhone('447700900123')).toBe('+447700900123')
    expect(displayPhone(null)).toBe('')
  })
})
