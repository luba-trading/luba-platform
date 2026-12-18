import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import MomoDeposits from './MomoDeposits'
import type { MomoDeposit } from '../lib/types'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../lib/supabase', () => ({ supabase: { rpc: db.rpc } }))

const row = (over: Partial<MomoDeposit> = {}): MomoDeposit => ({
  id: 'i1', amount_ugx: 50_000, momo_network: 'MTN', momo_number: '256772123456',
  reference: 'LB26121900007', status: 'awaiting_payment',
  expires_at: new Date(Date.now() + 3_600_000).toISOString(), created_at: '2026-12-19T08:00:00Z',
  matched_at: null, ...over,
})
const list = vi.hoisted(() => ({ value: [] as unknown[] }))

beforeEach(() => {
  list.value = []
  db.rpc.mockReset().mockImplementation((name: string) => Promise.resolve(
    name === 'get_my_momo_deposits' ? { data: list.value, error: null } : { data: null, error: null }))
})

describe('MomoDeposits', () => {
  it('shows nothing when there is nothing to show', async () => {
    const { container } = render(<MomoDeposits refreshKey={0} />)
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows a waiting deposit with its reference and a cancel button', async () => {
    list.value = [row()]
    render(<MomoDeposits refreshKey={0} />)
    expect(await screen.findByText('LB26121900007')).toBeInTheDocument()
    expect(screen.getByText('Waiting for payment')).toBeInTheDocument()
  })

  it('cancels through cancel_momo_deposit and reloads', async () => {
    list.value = [row()]
    render(<MomoDeposits refreshKey={0} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel deposit' }))
    expect(db.rpc).toHaveBeenCalledWith('cancel_momo_deposit', { _intent_id: 'i1' })
    expect(db.rpc.mock.calls.filter((c) => c[0] === 'get_my_momo_deposits')).toHaveLength(2)
  })

  it('treats a deposit past its time as expired even before the sweeper runs', async () => {
    list.value = [row({ expires_at: new Date(Date.now() - 60_000).toISOString() })]
    render(<MomoDeposits refreshKey={0} />)
    expect(await screen.findByText('Expired')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel deposit' })).not.toBeInTheDocument()
    expect(screen.getByText(/already paid, contact Luba support/)).toBeInTheDocument()
  })

  it('hides paid and cancelled deposits', async () => {
    list.value = [row({ status: 'paid' }), row({ id: 'i2', status: 'cancelled', reference: 'LB-X' })]
    const { container } = render(<MomoDeposits refreshKey={0} />)
    await Promise.resolve()
    expect(container).toBeEmptyDOMElement()
  })

  it('shows a cancel refusal', async () => {
    list.value = [row()]
    db.rpc.mockImplementation((name: string) => Promise.resolve(
      name === 'get_my_momo_deposits' ? { data: list.value, error: null }
        : { data: null, error: { message: 'That deposit is paid' } }))
    render(<MomoDeposits refreshKey={0} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Cancel deposit' }))
    expect(await screen.findByText('That deposit is paid')).toBeInTheDocument()
  })
})
