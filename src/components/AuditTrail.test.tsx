import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface Rec { table: string; ops: [string, unknown[]][] }
const db = vi.hoisted(() => ({
  calls: [] as { table: string; ops: [string, unknown[]][] }[],
  audit: vi.fn(), names: vi.fn(), search: vi.fn(), tables: vi.fn(), csv: vi.fn(),
}))
vi.mock('../lib/csv', () => ({ downloadCsv: db.csv }))
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (name: string) => Promise.resolve(name === 'list_audited_tables' ? db.tables() : { data: [], error: null }),
    from: (table: string) => {
      const rec: Rec = { table, ops: [] }
      db.calls.push(rec)
      const chain: unknown = new Proxy({}, {
        get(_t, prop: string) {
          if (prop === 'then') {
            return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
              const has = (n: string) => rec.ops.some(([o]) => o === n)
              const out = table === 'audit_log' ? db.audit(rec) : has('in') ? db.names(rec) : db.search(rec)
              return Promise.resolve(out).then(res, rej)
            }
          }
          return (...args: unknown[]) => { rec.ops.push([prop, args]); return chain }
        },
      })
      return chain
    },
  },
}))

const AuditTrail = (await import('./AuditTrail')).default

const ADMIN = '11111111-1111-1111-1111-111111111111'
const entry = (over: Record<string, unknown> = {}) => ({
  id: 5, actor_id: ADMIN, action: 'UPDATE', table_name: 'platform_settings', record_id: 'true',
  old_data: { trade_fee_ugx: 1000, updated_at: 'a' }, new_data: { trade_fee_ugx: 1500, updated_at: 'b', note: 'Fee review' },
  created_at: '2026-12-18T08:00:00Z', ...over,
})
const system = entry({ id: 4, actor_id: null, action: 'INSERT', table_name: 'stock_lots', record_id: 'lot-1',
  old_data: null, new_data: { grams: 5000 }, created_at: '2026-12-18T07:00:00Z' })

const auditCalls = () => db.calls.filter((c) => c.table === 'audit_log')
const last = () => auditCalls().at(-1)!
const op = (rec: Rec, name: string) => rec.ops.filter(([o]) => o === name).map(([, a]) => a)

beforeEach(() => {
  db.calls.length = 0
  db.audit.mockReset().mockReturnValue({ data: [entry(), system], error: null })
  db.names.mockReset().mockReturnValue({ data: [{ id: ADMIN, full_name: 'Grace Admin', email: 'grace@luba.example' }], error: null })
  db.search.mockReset().mockReturnValue({ data: [{ id: ADMIN, full_name: 'Grace Admin', email: 'grace@luba.example' }], error: null })
  db.tables.mockReset().mockReturnValue({ data: [{ table_name: 'platform_settings' }, { table_name: 'stock_lots' }], error: null })
  db.csv.mockReset()
})

async function setup() {
  render(<AuditTrail />)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await screen.findAllByText('Platform settings')
  return user
}

describe('AuditTrail', () => {
  it('shows the newest entries first, who made them, and what changed', async () => {
    await setup()
    expect(op(last(), 'order')[0]).toEqual(['id', { ascending: false }])
    expect(op(last(), 'limit')[0]).toEqual([51])
    expect(await screen.findByText(/Grace Admin · /)).toBeInTheDocument()
    expect(screen.getByText('trade fee ugx 1000 → 1500')).toBeInTheDocument()
    expect(screen.getByText(/System · /)).toBeInTheDocument()
    expect(screen.getByText('grams 5000')).toBeInTheDocument()
  })

  it('looks up the names of the people it shows, once', async () => {
    await setup()
    await screen.findByText(/Grace Admin · /)
    const lookups = db.calls.filter((c) => c.table === 'profiles' && c.ops.some(([o]) => o === 'in'))
    expect(lookups).toHaveLength(1)
    expect(op(lookups[0], 'in')[0]).toEqual(['id', [ADMIN]])
  })

  it('expands an entry to show before and after, and the reason given', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: /Platform settings/ }))
    expect(screen.getByText('Reason given: Fee review')).toBeInTheDocument()
    const cells = screen.getAllByText(/^(1000|1500)$/)
    expect(cells.map((c) => c.textContent)).toEqual(['1000', '1500'])
    expect(screen.queryByText('note')).not.toBeInTheDocument()
  })

  it('can show the entry exactly as recorded', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: /Platform settings/ }))
    await user.click(screen.getByRole('button', { name: 'Show full entry' }))
    expect(screen.getByText(/"trade_fee_ugx": 1500/)).toBeInTheDocument()
  })

  it('filters by what changed, from the list the database gives', async () => {
    const user = await setup()
    await user.click(screen.getByLabelText('What changed'))
    await user.click(await screen.findByRole('option', { name: 'Stock lots' }))
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(op(last(), 'eq')).toContainEqual(['table_name', 'stock_lots']))
  })

  it('filters by one record, on Enter, and from "History of this record"', async () => {
    const user = await setup()
    const box = screen.getByLabelText('Record id')
    fireEvent.change(box, { target: { value: ' lot-9 ' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(op(last(), 'eq')).toContainEqual(['record_id', 'lot-9']))

    await user.click(screen.getAllByRole('button', { name: /Stock lots/ })[0])
    await user.click(screen.getByRole('button', { name: 'History of this record' }))
    await waitFor(() => expect(op(last(), 'eq')).toContainEqual(['record_id', 'lot-1']))
    expect(screen.getByLabelText('Record id')).toHaveValue('lot-1')
  })

  it('filters by date in Kampala time, to the end of the last day', async () => {
    const user = await setup()
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-31' } })
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => {
      expect(op(last(), 'gte')).toContainEqual(['created_at', '2026-12-01T00:00:00+03:00'])
      expect(op(last(), 'lt')).toContainEqual(['created_at', '2027-01-01T00:00:00+03:00'])
    })
  })

  it('finds a person by name, without letting filter characters through, and filters by them', async () => {
    const user = await setup()
    fireEvent.change(screen.getByLabelText('Made by'), { target: { value: 'gra,ce)' } })
    await user.click(await screen.findByText('Grace Admin · grace@luba.example'))
    const search = db.calls.filter((c) => c.table === 'profiles' && c.ops.some(([o]) => o === 'or')).at(-1)!
    expect(op(search, 'or')[0][0]).toBe('full_name.ilike.%gra ce%,email.ilike.%gra ce%')
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(op(last(), 'eq')).toContainEqual(['actor_id', ADMIN]))
  })

  it('can ask for what the system did, with no person behind it', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'System actions' }))
    await user.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() => expect(op(last(), 'is')).toContainEqual(['actor_id', null]))
  })

  it('loads older entries after the last one shown', async () => {
    const many = Array.from({ length: 51 }, (_, i) => entry({ id: 100 - i, record_id: `r${i}` }))
    db.audit.mockReturnValueOnce({ data: many, error: null })
    const user = await setup()
    expect(screen.getAllByText('Platform settings')).toHaveLength(50)
    db.audit.mockReturnValueOnce({ data: [entry({ id: 50 })], error: null })
    await user.click(screen.getByRole('button', { name: 'Load older entries' }))
    await waitFor(() => expect(screen.getAllByText('Platform settings')).toHaveLength(51))
    expect(op(last(), 'lt')).toContainEqual(['id', 51])
    expect(screen.getByText('That is every entry that matches.')).toBeInTheDocument()
  })

  it('says so when nothing matches', async () => {
    db.audit.mockReturnValue({ data: [], error: null })
    render(<AuditTrail />)
    expect(await screen.findByText('No entries match.')).toBeInTheDocument()
  })

  it('shows a load failure', async () => {
    db.audit.mockReturnValue({ data: null, error: { message: 'permission denied for table audit_log' } })
    render(<AuditTrail />)
    expect(await screen.findByText(/permission denied/)).toBeInTheDocument()
  })

  it('clears the filters', async () => {
    const user = await setup()
    fireEvent.change(screen.getByLabelText('Record id'), { target: { value: 'x' } })
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByLabelText('Record id')).toHaveValue('')
    await waitFor(() => expect(op(last(), 'eq')).toEqual([]))
  })

  it('downloads what is on screen as a CSV, with the reason and the changes', async () => {
    const user = await setup()
    await screen.findByText(/Grace Admin · /)
    await user.click(screen.getByRole('button', { name: 'Download CSV' }))
    const [filename, rows] = db.csv.mock.calls[0]
    expect(filename).toBe('audit-trail.csv')
    expect(rows[0]).toEqual(['Entry', 'When', 'Person', 'Action', 'Table', 'Record', 'Reason', 'Changes'])
    expect(rows[1]).toEqual([5, '2026-12-18T08:00:00Z', 'Grace Admin', 'Changed', 'platform_settings', 'true',
      'Fee review', 'trade_fee_ugx: 1000 → 1500'])
    expect(rows[2][2]).toBe('System')
  })

  it('cannot change anything: it offers no way to edit or remove an entry', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: /Platform settings/ }))
    expect(within(document.body).queryByRole('button', { name: /delete|remove|edit/i })).not.toBeInTheDocument()
  })
})
