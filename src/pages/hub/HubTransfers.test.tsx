import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Hub from './Hub'

const db = vi.hoisted(() => ({ admin: false, status: 'requested', act: vi.fn() }))

vi.mock('../../lib/supabase', () => {
  const tables: Record<string, unknown[]> = {
    hubs: [{ id: 'h1', code: 'GUL', name: 'Gulu', district: 'Gulu' }], commodities: [], hub_managers: [{ hub_id: 'h1' }],
  }
  // Any chain of filters resolves to the table's rows.
  const query = (rows: unknown[]): unknown => new Proxy({}, {
    get: (_, key) => key === 'then'
      ? (done: (v: unknown) => void) => done({ data: rows, error: null })
      : () => query(rows),
  })
  return {
    supabase: {
      from: (t: string) => query(tables[t] ?? []),
      rpc: (name: string, args?: unknown) => {
        if (name === 'list_hub_transfers') {
          return Promise.resolve({ error: null, data: [{
            id: 't1', status: db.status, source_hub_id: 'h1', destination_hub_id: 'h2', source_hub_name: 'Gulu',
            destination_hub_name: 'Lira', owner_kind: 'platform', requested_at: '2026-12-14T08:00:00Z',
            requested_grams: 1000, dispatched_grams: 0, received_grams: 0, discrepancy_grams: 0,
          }] })
        }
        return /^(list_|get_|hub_stock)/.test(name) ? Promise.resolve({ data: [], error: null }) : db.act(name, args)
      },
    },
  }
})
vi.mock('../../auth/AuthProvider', () => ({
  useAuth: () => ({ session: { user: { id: 'me' } }, hasRole: () => db.admin }),
}))

const show = async (admin: boolean, status: string) => {
  db.admin = admin
  db.status = status
  render(<Hub />)
  await screen.findByText(/Gulu → Lira/)
}

describe('hub transfers', () => {
  beforeEach(() => { db.act.mockReset().mockResolvedValue({ error: null }) })

  it('lets only an admin approve', async () => {
    await show(false, 'requested')
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
  })
  it('approves as an admin', async () => {
    await show(true, 'requested')
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(db.act).toHaveBeenCalledWith('approve_hub_transfer', { _transfer_id: 't1' })
  })
  it('dispatches an approved transfer from the source hub', async () => {
    await show(false, 'approved')
    await userEvent.click(screen.getByRole('button', { name: 'Dispatch' }))
    expect(db.act).toHaveBeenCalledWith('dispatch_hub_transfer', { _transfer_id: 't1' })
  })
  it('does nothing when the person backs out of cancelling', async () => {
    await show(true, 'requested')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(db.act).not.toHaveBeenCalled()
  })
  it('cancels once confirmed', async () => {
    await show(true, 'requested')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel transfer' }))
    expect(db.act).toHaveBeenCalledWith('cancel_hub_transfer', { _transfer_id: 't1', _reason: null })
  })
})
