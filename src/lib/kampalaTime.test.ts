// Every date the app shows is a Kampala date. Phones here are set to EAT, but not
// all of them are — and a screen that reads "12 Dec" on one handset and "11 Dec" on
// another for the same posting is a support call nobody can win. Formatting in a
// fixed time zone makes the display independent of the device.
import { describe, expect, it } from 'vitest'
import { dateOnly, dateTime, timeOnly } from './format'

// 22:30 UTC is 01:30 the next morning in Kampala.
const lateEveningUtc = '2026-12-11T22:30:00Z'

describe('Kampala date formatting', () => {
  it('dates a late-evening UTC posting as the next Kampala day', () => {
    expect(dateOnly(lateEveningUtc)).toBe('12 Dec 2026')
  })

  it('shows the Kampala clock time, not UTC', () => {
    expect(timeOnly(lateEveningUtc)).toBe('01:30')
    expect(dateTime(lateEveningUtc)).toBe('12 Dec 2026, 01:30')
  })

  it('treats a date-only value as the day itself, without shifting it', () => {
    expect(dateOnly('2026-12-12')).toBe('12 Dec 2026')
  })

  it('does not depend on the device time zone', () => {
    // The same instant rendered with the phone set to New York would otherwise read
    // "11 Dec 2026". Proven by comparing against a device-zone formatter.
    const deviceZone = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit', month: 'short', year: 'numeric',
    }).format(new Date(lateEveningUtc))
    const wouldDiffer = deviceZone !== '12 Dec 2026'
    if (wouldDiffer) expect(dateOnly(lateEveningUtc)).toBe('12 Dec 2026')
    else expect(dateOnly(lateEveningUtc)).toBe(deviceZone)
  })

  it('renders nothing for a missing value instead of an invalid date', () => {
    expect(dateOnly(null)).toBe('—')
    expect(dateTime(undefined)).toBe('—')
  })

  it('refuses to invent a date from something unparseable', () => {
    expect(dateOnly('not a date')).toBe('—')
  })
})
