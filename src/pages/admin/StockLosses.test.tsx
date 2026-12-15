import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import StockLosses from './StockLosses'

const db = vi.hoisted(() => ({ rows: [] as unknown[], act: vi.fn() }))
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) =>
      name === 'list_stock_loss_requests' ? Promise.resolve({ data: db.rows, error: null }) : db.act(name, args),
  },
}))
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } } }) }))

const row = (by: string) => ({
  id: 'r1', status: 'pending', lot_code: 'LOT-1', hub_name: 'Kampala', commodity_name: 'Maize', owner_kind: 'farmer',
  owner_id: 'f1', state: 'available', grams: 30000, reason: 'Water damage', requested_by: by, requested_by_name: 'Sam',
  requested_at: '2026-12-15T08:00:00Z', decided_by_name: null, decision_note: null,
})

describe('stock losses', () => {
  beforeEach(() => { db.act.mockReset().mockResolvedValue({ error: null }) })

  it('does not let the requester approve their own request', async () => {
    db.rows = [row('me')]
    render(<StockLosses />)
    expect(await screen.findByRole('button', { name: 'Waiting for another admin' })).toHaveProperty('disabled', true)
  })
  it('approves through review_stock_loss after a confirmation', async () => {
    db.rows = [row('someone-else')]
    render(<StockLosses />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Approve' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve and remove stock' }))
    expect(db.act).toHaveBeenCalledWith('review_stock_loss', { _request_id: 'r1', _approve: true, _note: null })
  })
  it('needs a reason to reject, and does nothing if the person backs out', async () => {
    db.rows = [row('someone-else')]
    render(<StockLosses />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Reject' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
    expect(db.act).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Reject' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: 'Reject' })).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('textbox'), 'Not verified')
    await user.click(dialog.getByRole('button', { name: 'Reject' }))
    expect(db.act).toHaveBeenCalledWith('review_stock_loss', { _request_id: 'r1', _approve: false, _note: 'Not verified' })
  })
})
