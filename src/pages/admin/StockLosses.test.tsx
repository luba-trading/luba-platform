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

  it('gives the requester no way to decide their own request, only to withdraw it', async () => {
    db.rows = [row('me')]
    render(<StockLosses />)
    expect(await screen.findByText('Waiting for another admin')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument()
  })
  it('withdraws their own request through cancel_stock_loss_request after a confirmation', async () => {
    db.rows = [row('me')]
    render(<StockLosses />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel request' }))
    expect(db.act).toHaveBeenCalledWith('cancel_stock_loss_request', { _request_id: 'r1' })
  })
  it('does nothing when they back out of withdrawing', async () => {
    db.rows = [row('me')]
    render(<StockLosses />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
    expect(db.act).not.toHaveBeenCalled()
  })
  it('shows why a withdrawal was refused, for instance when another admin decided it first', async () => {
    db.rows = [row('me')]
    db.act.mockResolvedValue({ error: { message: 'Only your own pending request can be cancelled' } })
    render(<StockLosses />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel request' }))
    expect(await screen.findByText('Only your own pending request can be cancelled')).toBeInTheDocument()
  })
  it('does not offer to withdraw someone else\'s request', async () => {
    db.rows = [row('someone-else')]
    render(<StockLosses />)
    await screen.findByRole('button', { name: 'Approve' })
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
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
