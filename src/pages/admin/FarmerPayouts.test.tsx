import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FarmerPayouts from './FarmerPayouts'

const db = vi.hoisted(() => ({ rows: {} as Record<string, unknown[]>, act: vi.fn() }))

vi.mock('../../lib/supabase', () => ({
  supabase: {
    // list_* and get_* fill the screen; every other call is an action to assert on.
    rpc: (name: string, args?: unknown) =>
      /^(list|get)_/.test(name) ? Promise.resolve({ data: db.rows[name] ?? [], error: null }) : db.act(name, args),
  },
}))
vi.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } } }) }))

const payout = (status: 'requested' | 'approved') => ({
  id: 'p1', status, amount_ugx: 300000, farmer_name: 'Okello', hub_name: 'Gulu', destination: 'MTN 0772000000',
  requested_at: '2026-12-14T08:00:00Z', requested_by_name: 'A', approved_by_name: null, paid_by_name: null, note: null,
})

const start = async (status: 'requested' | 'approved', button: string) => {
  db.rows = { list_farmer_payouts: [payout(status)] }
  render(<FarmerPayouts />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: button }))
  return { user, dialog: within(screen.getByRole('dialog')) }
}

describe('farmer payouts', () => {
  beforeEach(() => { db.act.mockReset().mockResolvedValue({ error: null }) })

  it('approves a requested payout', async () => {
    const { user, dialog } = await start('requested', 'Approve')
    await user.click(dialog.getByRole('button', { name: 'Approve' }))
    expect(db.act).toHaveBeenCalledWith('approve_farmer_payout', { _payout_id: 'p1', _note: null })
  })

  it('will not mark a payout as sent without a reference', async () => {
    const { user, dialog } = await start('approved', 'Mark as sent')
    const confirm = dialog.getByRole('button', { name: 'Mark as sent' })
    expect(confirm).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('textbox'), 'TX9')
    await user.click(confirm)
    expect(db.act).toHaveBeenCalledWith('complete_farmer_payout', { _payout_id: 'p1', _reference: 'TX9', _note: null })
  })

  it('needs a reason to cancel, and shows a server refusal', async () => {
    db.act.mockResolvedValue({ error: { message: 'Not allowed' } })
    const { user, dialog } = await start('requested', 'Cancel')
    const confirm = dialog.getByRole('button', { name: 'Cancel payout' })
    expect(confirm).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('textbox'), 'Duplicate')
    await user.click(confirm)
    expect(db.act).toHaveBeenCalledWith('cancel_farmer_payout', { _payout_id: 'p1', _reason: 'Duplicate' })
    expect(await dialog.findByText('Not allowed')).toBeTruthy()
  })
  it('does not let the requester approve their own payout', async () => {
    db.rows = { list_farmer_payouts: [{ ...payout('requested'), requested_by: 'me' }] }
    render(<FarmerPayouts />)
    const own = await screen.findByRole('button', { name: 'Waiting for another admin' })
    expect(own).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', false)
  })
})
