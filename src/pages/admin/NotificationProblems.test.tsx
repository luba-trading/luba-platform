import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import NotificationProblems from './NotificationProblems'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: db.rpc } }))
const row = {
  id: 'n1', created_at: '2026-12-15T08:00:00Z', recipient_name: 'Recipient', channel: 'sms',
  template: 'deposit_credited', status: 'failed', attempts: 5, max_attempts: 5,
  next_attempt_at: null, claimed_at: null, last_error: 'Delivery status unknown', provider_reference: null, total_count: 1,
}
const show = () => render(<MemoryRouter><NotificationProblems /></MemoryRouter>)
beforeEach(() => db.rpc.mockReset())
describe('notification problems', () => {
  it('displays failure details and warns about duplicate sends', async () => {
    db.rpc.mockResolvedValue({ data: [row], error: null }); show()
    expect(await screen.findByText('Delivery status unknown')).toBeInTheDocument()
    expect(screen.getByText(/automatic retry can send a duplicate/)).toBeInTheDocument()
    expect(screen.getByText(/5 of 5 attempts/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /resend|retry message/i })).not.toBeInTheDocument()
    expect(db.rpc).toHaveBeenCalledWith('list_notification_problems')
  })
  it('explains that an empty list is not proof of provider health', async () => {
    db.rpc.mockResolvedValue({ data: [], error: null }); show()
    expect(await screen.findByText(/does not verify that providers or scheduled jobs are running/)).toBeInTheDocument()
  })
  it('shows errors, rather than an empty healthy state, and supports refresh', async () => {
    db.rpc.mockResolvedValueOnce({ data: null, error: { message: 'not authorised' } }).mockResolvedValueOnce({ data: [row], error: null })
    show(); expect(await screen.findByText(/not authorised/)).toBeInTheDocument()
    expect(screen.queryByText(/No notification problems found/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText('Delivery status unknown')).toBeInTheDocument()
  })
  it('labels stale and pending work, and reports a truncated result set', async () => {
    db.rpc.mockResolvedValue({ data: [{ ...row, id: 'n1', status: 'sending', total_count: 103 },
      { ...row, id: 'n2', status: 'pending', next_attempt_at: '2026-12-15T09:00:00Z', total_count: 103 }], error: null })
    show()
    expect(await screen.findByText('Stale claim')).toBeInTheDocument()
    expect(screen.getByText('Waiting to retry')).toBeInTheDocument()
    expect(screen.getByText(/Showing 2 of 103 problems/)).toBeInTheDocument()
    expect(within(screen.getByText('Stale claim').closest('.MuiBox-root') ?? document.body).getByText(/provider may already have accepted/)).toBeInTheDocument()
  })
})
