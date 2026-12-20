import { describe, expect, it } from 'vitest'
import { actionLabel, changedFields, formatValue, reasonOf, summarize, tableLabel, type AuditRow } from './auditDiff'

const row = (over: Partial<AuditRow>): AuditRow => ({
  id: 1, actor_id: 'u1', action: 'UPDATE', table_name: 'stock_lots', record_id: 'r1',
  old_data: null, new_data: null, created_at: '2026-12-18T08:00:00Z', ...over,
})

describe('changedFields', () => {
  it('lists only what an update changed, ignoring the timestamp', () => {
    const r = row({
      old_data: { id: 'r1', grams: 1000, status: 'open', updated_at: 'a' },
      new_data: { id: 'r1', grams: 900, status: 'open', updated_at: 'b' },
    })
    expect(changedFields(r)).toEqual([{ field: 'grams', from: 1000, to: 900 }])
  })

  it('lists every field of an addition, and every field of a removal', () => {
    expect(changedFields(row({ action: 'INSERT', new_data: { b: 2, a: 1 } }))).toEqual([
      { field: 'a', from: undefined, to: 1 }, { field: 'b', from: undefined, to: 2 },
    ])
    expect(changedFields(row({ action: 'DELETE', old_data: { a: 1 } }))).toEqual([{ field: 'a', from: 1, to: undefined }])
  })

  it('sees a nested value that changed, and an unchanged one that was only reordered', () => {
    const r = row({ old_data: { p: { x: 1, y: 2 }, q: [1, 2] }, new_data: { p: { x: 1, y: 3 }, q: [1, 2] } })
    expect(changedFields(r).map((c) => c.field)).toEqual(['p'])
  })

  it('treats a missing value and null as the same', () => {
    expect(changedFields(row({ old_data: { a: null }, new_data: {} }))).toEqual([])
  })

  it('finds nothing in an update that only touched the timestamp', () => {
    const r = row({ old_data: { updated_at: 'a' }, new_data: { updated_at: 'b' } })
    expect(changedFields(r)).toEqual([])
    expect(summarize(r)).toBe('No visible change (timestamp only)')
  })
})

describe('reasonOf', () => {
  it('returns the note given with a change, and leaves it out of the fields', () => {
    const r = row({ old_data: { fee: 1000 }, new_data: { fee: 1500, note: 'Fee review' } })
    expect(reasonOf(r)).toBe('Fee review')
    expect(changedFields(r).map((c) => c.field)).toEqual(['fee'])
  })
  it('is null when there is none, or when it did not change', () => {
    expect(reasonOf(row({ new_data: { fee: 1 } }))).toBeNull()
    expect(reasonOf(row({ old_data: { note: 'same' }, new_data: { note: 'same' } }))).toBeNull()
    expect(reasonOf(row({ new_data: { note: '  ' } }))).toBeNull()
  })
  it('does not hide a note that is an ordinary field which did change', () => {
    const r = row({ old_data: { note: 'old' }, new_data: { note: 'new' } })
    expect(reasonOf(r)).toBe('new')
  })
})

describe('summarize', () => {
  it('reads as a line', () => {
    expect(summarize(row({ old_data: { grams: 1000 }, new_data: { grams: 900 } }))).toBe('grams 1000 → 900')
  })
  it('names the first three changes and counts the rest', () => {
    const r = row({ old_data: { a: 1, b: 1, c: 1, d: 1, e: 1 }, new_data: { a: 2, b: 2, c: 2, d: 2, e: 2 } })
    expect(summarize(r)).toBe('a 1 → 2 · b 1 → 2 · c 1 → 2 · and 2 more')
  })
  it('reads an addition without arrows', () => {
    expect(summarize(row({ action: 'INSERT', new_data: { grams: 1000 } }))).toBe('grams 1000')
  })
  it('spaces field names out', () => {
    expect(summarize(row({ action: 'INSERT', new_data: { trade_fee_ugx: 1 } }))).toBe('trade fee ugx 1')
  })
})

describe('formatValue', () => {
  it('shows null as a dash and an empty string as empty', () => {
    expect(formatValue(null)).toBe('—')
    expect(formatValue('')).toBe('(empty)')
    expect(formatValue(undefined)).toBe('')
  })
  it('writes objects as JSON and booleans as words', () => {
    expect(formatValue({ a: 1 })).toBe('{"a":1}')
    expect(formatValue(false)).toBe('false')
  })
  it('shortens a long value', () => {
    const s = formatValue('x'.repeat(200))
    expect(s.length).toBe(80)
    expect(s.endsWith('…')).toBe(true)
  })
})

describe('labels', () => {
  it('turns a table name into words, and an action into a verb', () => {
    expect(tableLabel('stock_lots')).toBe('Stock lots')
    expect(tableLabel('opening_cost')).toBe('Opening cost')
    expect(actionLabel('INSERT')).toBe('Added')
    expect(actionLabel('UPDATE')).toBe('Changed')
    expect(actionLabel('DELETE')).toBe('Removed')
    expect(actionLabel('OTHER')).toBe('OTHER')
  })
})
