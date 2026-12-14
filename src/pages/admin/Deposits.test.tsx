import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Deposits from './Deposits'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
const row = {
  id: 'd1', amount_ugx: 200000, bank_reference: 'BR77', proof_path: 'u/p.pdf', status: 'pending',
  created_at: '2026-12-14T08:00:00Z', investor: { full_name: 'Jane Akello' },
}

vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: db.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({ order: () => Promise.resolve({ data: [row], error: null }) }),
        neq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }),
      }),
    }),
  },
}))

const open = async (name: 'Approve' | 'Reject') => {
  render(<Deposits />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name }))
  return { user, dialog: within(screen.getByRole('dialog')) }
}

describe('admin deposits', () => {
  beforeEach(() => { db.rpc.mockReset().mockResolvedValue({ error: null }) })

  it('approves through review_bank_deposit', async () => {
    const { user, dialog } = await open('Approve')
    await user.click(dialog.getByRole('button', { name: /approve/i }))
    expect(db.rpc).toHaveBeenCalledWith('review_bank_deposit', { _request_id: 'd1', _approve: true, _note: null })
  })

  it('requires a reason to reject', async () => {
    const { user, dialog } = await open('Reject')
    const confirm = dialog.getByRole('button', { name: /reject/i })
    expect(confirm).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('textbox'), 'Wrong amount')
    await user.click(confirm)
    expect(db.rpc).toHaveBeenCalledWith('review_bank_deposit', { _request_id: 'd1', _approve: false, _note: 'Wrong amount' })
  })

  it('keeps the dialog open and shows a server refusal', async () => {
    db.rpc.mockResolvedValue({ error: { message: 'Not allowed' } })
    const { user, dialog } = await open('Approve')
    await user.click(dialog.getByRole('button', { name: /approve/i }))
    expect(await dialog.findByText('Not allowed')).toBeTruthy()
  })
})
