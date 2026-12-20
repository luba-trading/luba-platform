/** One row of `audit_log`, as the Audit trail screen reads it. */
export interface AuditRow {
  id: number
  actor_id: string | null
  action: string
  table_name: string
  record_id: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  created_at: string
}

export interface FieldChange { field: string; from: unknown; to: unknown }

// Touched by every update and says nothing about what was changed.
const NOISE = new Set(['updated_at'])
// A reason given for the change, shown on its own rather than as one more field.
const REASON_KEY = 'note'

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The reason recorded with the change, when there is one (settings changes, buy-outs, advance recoveries). */
export function reasonOf(row: AuditRow): string | null {
  const v = row.new_data?.[REASON_KEY]
  const before = row.old_data?.[REASON_KEY]
  return typeof v === 'string' && v.trim() !== '' && !same(v, before) ? v : null
}

/**
 * What the entry changed: for an update only the fields whose value differs, for an addition every
 * field it was created with, for a removal every field it had. The reason is left out, because it
 * is shown separately.
 */
export function changedFields(row: AuditRow): FieldChange[] {
  const before = row.old_data ?? {}
  const after = row.new_data ?? {}
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((k) => !NOISE.has(k) && !(k === REASON_KEY && reasonOf(row) !== null))
    .sort()
  if (row.old_data && row.new_data) {
    return keys.filter((k) => !same(before[k], after[k])).map((k) => ({ field: k, from: before[k], to: after[k] }))
  }
  return keys.map((k) => ({ field: k, from: row.old_data ? before[k] : undefined, to: row.new_data ? after[k] : undefined }))
}

const MAX = 80

/** A value as it reads in a line of the trail. */
export function formatValue(v: unknown): string {
  if (v === undefined) return ''
  if (v === null) return '—'
  const s = typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > MAX ? `${s.slice(0, MAX - 1)}…` : s === '' ? '(empty)' : s
}

/** "grams 1000 → 900", or the first few fields when more than one changed. */
export function summarize(row: AuditRow): string {
  const changes = changedFields(row)
  if (changes.length === 0) return row.action === 'UPDATE' ? 'No visible change (timestamp only)' : 'No fields'
  const shown = changes.slice(0, 3).map((c) => {
    if (c.from === undefined) return `${humanField(c.field)} ${formatValue(c.to)}`
    if (c.to === undefined) return `${humanField(c.field)} ${formatValue(c.from)}`
    return `${humanField(c.field)} ${formatValue(c.from)} → ${formatValue(c.to)}`
  })
  const more = changes.length - shown.length
  return more > 0 ? `${shown.join(' · ')} · and ${more} more` : shown.join(' · ')
}

export const humanField = (f: string) => f.replace(/_/g, ' ')

/** `stock_lots` → "Stock lots". Business events with no table (`opening_cost`) read the same way. */
export function tableLabel(name: string): string {
  const s = name.replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export const actionLabel = (action: string): string =>
  action === 'INSERT' ? 'Added' : action === 'UPDATE' ? 'Changed' : action === 'DELETE' ? 'Removed' : action
