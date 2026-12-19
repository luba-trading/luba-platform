import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HubLossRequests from './HubLossRequests'

const db = vi.hoisted(() => ({ rows: [] as unknown[], act: vi.fn(), list: vi.fn() }))
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) =>
      name === 'list_my_stock_loss_requests' ? db.list() : db.act(name, args),
  },
}))

const req = (over: Record<string, unknown> = {}) => ({
  id: 'r1', hub_id: 'h1', status: 'pending', lot_code: 'LOT-1', commodity_name: 'Maize', state: 'available',
  grams: 30000, reason: 'Water damage', requested_at: '2026-12-18T08:00:00Z', decided_by_name: null,
  decided_at: null, decision_note: null, ...over,
})

beforeEach(() => {
  db.rows = []
  db.act.mockReset().mockResolvedValue({ error: null })
  db.list.mockReset().mockImplementation(() => Promise.resolve({ data: db.rows, error: null }))
})

describe('HubLossRequests', () => {
  it('shows nothing when the person has made no requests at this hub', async () => {
    db.rows = [req({ hub_id: 'elsewhere' })]
    const { container } = render(<HubLossRequests hubId="h1" version={0} />)
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })

  it('lists a pending request with its quantity, reason and a cancel button', async () => {
    db.rows = [req()]
    render(<HubLossRequests hubId="h1" version={0} />)
    expect(await screen.findByText(/30 kg · LOT-1 · Maize/)).toBeInTheDocument()
    expect(screen.getByText('Water damage')).toBeInTheDocument()
    expect(screen.getByText('Waiting for an admin')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument()
  })

  it('tells the requester why a request was rejected, and who rejected it', async () => {
    db.rows = [req({ status: 'rejected', decided_by_name: 'Grace Admin', decision_note: 'Already in the stocktake' })]
    render(<HubLossRequests hubId="h1" version={0} />)
    expect(await screen.findByText('Rejected by Grace Admin: Already in the stocktake')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
  })

  it('offers no cancel on an approved or cancelled request', async () => {
    db.rows = [req({ status: 'approved' }), req({ id: 'r2', status: 'cancelled' })]
    render(<HubLossRequests hubId="h1" version={0} />)
    await screen.findByText('Approved')
    expect(screen.getByText('Cancelled')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
  })

  it('cancels through cancel_stock_loss_request after a confirmation, then reloads', async () => {
    db.rows = [req()]
    render(<HubLossRequests hubId="h1" version={0} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))
    db.rows = [req({ status: 'cancelled' })]
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel request' }))
    expect(db.act).toHaveBeenCalledWith('cancel_stock_loss_request', { _request_id: 'r1' })
    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
  })

  it('does nothing when the person backs out', async () => {
    db.rows = [req()]
    render(<HubLossRequests hubId="h1" version={0} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
    expect(db.act).not.toHaveBeenCalled()
  })

  it('shows a refusal, and the list as it now stands', async () => {
    db.rows = [req()]
    db.act.mockResolvedValue({ error: { message: 'Only your own pending request can be cancelled' } })
    render(<HubLossRequests hubId="h1" version={0} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel request' }))
    db.rows = [req({ status: 'approved', decided_by_name: 'Grace Admin' })]
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel request' }))
    expect(await screen.findByText('Only your own pending request can be cancelled')).toBeInTheDocument()
    expect(await screen.findByText('Approved')).toBeInTheDocument()
  })

  it('reloads when a loss has just been requested', async () => {
    const { rerender } = render(<HubLossRequests hubId="h1" version={0} />)
    await Promise.resolve()
    expect(db.list).toHaveBeenCalledTimes(1)
    rerender(<HubLossRequests hubId="h1" version={1} />)
    await Promise.resolve()
    expect(db.list).toHaveBeenCalledTimes(2)
  })

  it('shows a load failure', async () => {
    db.list.mockResolvedValue({ data: null, error: { message: 'permission denied' } })
    render(<HubLossRequests hubId="h1" version={0} />)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })
})
