import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, fill, ok, refusal } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: Dialog } = await import('./CreditRequestActionDialog')

const req = {
  id: 'r1', lot_code: 'GUL-001', farmer_name: 'Okello', hub_name: 'Gulu', commodity_name: 'Maize', amount_ugx: 120_000,
  due_date: null, note: null, reference: null, status: 'pending' as const, requested_by_name: 'Amos',
  requested_at: '2026-12-14T08:00:00Z', approved_by_name: null, cancel_reason: null,
}

function setup(action: 'approve' | 'cancel', me = 'me') {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<Dialog req={req} action={action} me={me} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

describe('CreditRequestActionDialog', () => {
  it('approves with a null note when none is typed', async () => {
    const { user, onDone } = setup('approve')
    await user.click(button('Approve'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('approve_outright_credit', { _request_id: 'r1', _decision_note: null })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('cancels only once a reason is given', async () => {
    const { user, onDone } = setup('cancel')
    fill(/reason/i, '   ')
    expect(button('Cancel request')).toBeDisabled()
    fill(/reason/i, ' Duplicate ')
    await user.click(button('Cancel request'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('cancel_outright_credit_request', { _request_id: 'r1', _reason: 'Duplicate' })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('stays open and shows a refusal, such as approving your own request', async () => {
    rpc.mockResolvedValue(refusal('A different admin must approve'))
    const { user, onDone } = setup('approve')
    await user.click(button('Approve'))
    expect(await screen.findByText('A different admin must approve')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('shows the amount and who asked before approval', () => {
    setup('approve')
    expect(screen.getByText(/UGX 120,000 · Okello · lot GUL-001/)).toBeInTheDocument()
    expect(screen.getByText(/Requested by Amos/)).toBeInTheDocument()
  })
})
