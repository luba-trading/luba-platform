import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Withdrawals from './Withdrawals'

const db = vi.hoisted(() => ({ open: [] as unknown[], rpc: vi.fn() }))

vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: db.rpc,
    // The screen makes two reads: open requests (.in) and closed ones (.not).
    from: () => ({
      select: () => ({
        in: () => ({ order: () => Promise.resolve({ data: db.open, error: null }) }),
        not: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }),
      }),
    }),
  },
}))
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } } }) }))

const request = (over: Record<string, unknown> = {}) => ({
  id: 'w1', amount_ugx: 50000, fee_ugx: 1000, method: 'momo', momo_network: 'mtn', momo_number: '0772000000',
  status: 'pending', needs_second_approval: false, first_approved_by: null, second_approved_by: null,
  created_at: '2026-12-14T08:00:00Z', investor: { full_name: 'Jane Akello' }, first_approver: null, ...over,
})

const show = async (row: unknown) => {
  db.open = [row]
  render(<Withdrawals />)
  await screen.findByText(/Verified name: Jane Akello/)
  return userEvent.setup()
}
const button = (name: string) => screen.getByRole('button', { name })

describe('admin withdrawals', () => {
  beforeEach(() => { db.rpc.mockReset().mockResolvedValue({ error: null }) })

  it('approves through review_withdrawal', async () => {
    const user = await show(request())
    await user.click(button('Approve'))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Approve' }))
    expect(db.rpc).toHaveBeenCalledWith('review_withdrawal', { _request_id: 'w1', _approve: true, _note: null })
  })

  it('will not reject without a reason', async () => {
    const user = await show(request())
    await user.click(button('Reject'))
    const confirm = screen.getByRole('button', { name: 'Reject and return money' })
    expect(confirm).toHaveProperty('disabled', true)
    await user.type(screen.getByRole('textbox'), 'Wrong number')
    await user.click(confirm)
    expect(db.rpc).toHaveBeenCalledWith('review_withdrawal', { _request_id: 'w1', _approve: false, _note: 'Wrong number' })
  })

  it('does not let the first approver give the second approval', async () => {
    await show(request({ needs_second_approval: true, first_approved_by: 'me' }))
    expect(button('Waiting for another admin')).toHaveProperty('disabled', true)
  })

  it('does not let an approver record the payout', async () => {
    await show(request({ status: 'approved', first_approved_by: 'me' }))
    expect(button('Mark as paid')).toHaveProperty('disabled', true)
    expect(button('Payout failed')).toHaveProperty('disabled', true)
  })

  it('records a payout with its reference, and shows a server refusal', async () => {
    db.rpc.mockResolvedValue({ error: { message: 'Not allowed' } })
    const user = await show(request({ status: 'approved', first_approved_by: 'other' }))
    await user.click(button('Mark as paid'))
    await user.type(screen.getByRole('textbox'), 'TX123')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as paid' }))
    expect(db.rpc).toHaveBeenCalledWith('complete_withdrawal',
      { _request_id: 'w1', _paid: true, _payout_reference: 'TX123', _note: null })
    expect(await screen.findByText('Not allowed')).toBeTruthy()
  })
})
