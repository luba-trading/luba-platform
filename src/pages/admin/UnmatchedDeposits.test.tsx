import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import UnmatchedDeposits from './UnmatchedDeposits'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: db.rpc } }))

const open = {
  id: 'u1', provider: 'pesapal', provider_reference: 'PP-1', amount_ugx: 75000,
  payer_number: '256772123456', payer_name: 'Jane Akello',
  reason: 'Deposit LB26121900001 was for 50000 but 75000 arrived', status: 'open',
  arrived_at: '2026-12-18T08:00:00Z', resolution_note: null, resolved_by_name: null,
}
const placed = {
  ...open, id: 'u2', provider_reference: 'PP-0', status: 'resolved', amount_ugx: 20000,
  resolution_note: 'Refund pending', resolved_by_name: 'Admin One',
}
const investor = { id: 'inv-1', full_name: 'Peter Okello', email: 'peter@example.com', phone: null }

const rows = vi.hoisted(() => ({ value: [] as unknown[] }))

beforeEach(() => {
  rows.value = []
  db.rpc.mockReset().mockImplementation((name: string) => {
    if (name === 'list_unmatched_deposits') return Promise.resolve({ data: rows.value, error: null })
    if (name === 'admin_list_users') return Promise.resolve({ data: [investor], error: null })
    return Promise.resolve({ data: 'entry-1', error: null })
  })
})

async function openDialog() {
  rows.value = [open]
  render(<UnmatchedDeposits />)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await user.click(await screen.findByRole('button', { name: 'Place' }))
  return { user, dialog: within(screen.getByRole('dialog')) }
}

describe('unmatched Mobile Money deposits', () => {
  it('says so when nothing is waiting', async () => {
    render(<UnmatchedDeposits />)
    expect(await screen.findByText('No unmatched payments.')).toBeInTheDocument()
  })

  it('shows the payer and why it did not match', async () => {
    rows.value = [open]
    render(<UnmatchedDeposits />)
    expect(await screen.findByText(/UGX 75,000 · Jane Akello/)).toBeInTheDocument()
    expect(screen.getByText(/was for 50000 but 75000 arrived/)).toBeInTheDocument()
    expect(screen.getByText(/0772 123 456/)).toBeInTheDocument()
  })

  it('lists placed payments with their note and who placed them', async () => {
    rows.value = [placed]
    render(<UnmatchedDeposits />)
    expect(await screen.findByText(/Refund pending · Admin One/)).toBeInTheDocument()
  })

  it('credits the chosen investor through resolve_unmatched_deposit', async () => {
    const { user, dialog } = await openDialog()
    const confirm = dialog.getByRole('button', { name: 'Credit wallet' })
    expect(confirm).toBeDisabled()

    fireEvent.change(dialog.getByLabelText('Find the investor'), { target: { value: 'peter' } })
    await user.click(await dialog.findByText('Peter Okello'))
    await user.type(dialog.getByLabelText('Why this investor'), 'Quoted his number by phone')
    await user.click(confirm)

    expect(db.rpc).toHaveBeenCalledWith('resolve_unmatched_deposit', {
      _unmatched_id: 'u1', _investor_id: 'inv-1', _note: 'Quoted his number by phone',
    })
  })

  it('holds the money in suspense with no investor', async () => {
    const { user, dialog } = await openDialog()
    await user.click(dialog.getByLabelText(/Hold in suspense/))
    await user.type(dialog.getByLabelText('Where it is going'), 'Refund to payer')
    await user.click(dialog.getByRole('button', { name: 'Hold in suspense' }))

    expect(db.rpc).toHaveBeenCalledWith('resolve_unmatched_deposit', {
      _unmatched_id: 'u1', _investor_id: null, _note: 'Refund to payer',
    })
  })

  it('needs a note before it can be placed', async () => {
    const { user, dialog } = await openDialog()
    await user.click(dialog.getByLabelText(/Hold in suspense/))
    expect(dialog.getByRole('button', { name: 'Hold in suspense' })).toBeDisabled()
  })

  it('keeps the dialog open and shows a server refusal', async () => {
    db.rpc.mockImplementation((name: string) => Promise.resolve(
      name === 'list_unmatched_deposits' ? { data: [open], error: null }
        : { data: null, error: { message: 'You cannot place unmatched money into your own wallet' } }))
    render(<UnmatchedDeposits />)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.click(await screen.findByRole('button', { name: 'Place' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.click(dialog.getByLabelText(/Hold in suspense/))
    await user.type(dialog.getByLabelText('Where it is going'), 'x')
    await user.click(dialog.getByRole('button', { name: 'Hold in suspense' }))
    expect(await dialog.findByText(/cannot place unmatched money/)).toBeInTheDocument()
  })
})
