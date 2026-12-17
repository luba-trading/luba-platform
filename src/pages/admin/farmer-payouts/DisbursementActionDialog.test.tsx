import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, fill, ok, refusal } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: Dialog } = await import('./DisbursementActionDialog')

const req = {
  id: 'r1', kind: 'consignment_advance' as const, farmer_id: 'f1', farmer_name: 'Okello', hub_name: 'Gulu', commodity_name: null,
  obligation_id: null, lot_id: null, amount_ugx: 80_000, method: 'mobile_money' as const, momo_network: 'MTN',
  momo_number: '0772000000', bank_name: null, bank_account_number: null, reference: 'TX1', note: null,
  status: 'pending' as const, requested_by: 'me', requested_by_name: 'A', requested_at: '2026-12-14T08:00:00Z',
  approved_by_name: null, approved_at: null, cancelled_by_name: null, cancelled_at: null, cancel_reason: null,
}

function setup(action: 'approve' | 'cancel', me = 'me') {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<Dialog req={req} action={action} me={me} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

describe('DisbursementActionDialog', () => {
  it('approves with a null note when none is typed', async () => {
    const { user, onDone } = setup('approve')
    await user.click(button('Approve'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('approve_farmer_disbursement', { _request_id: 'r1', _decision_note: null })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('cancels only once a reason is given', async () => {
    const { user, onDone } = setup('cancel')
    fill(/reason/i, '   ')
    await user.click(button('Cancel request'))
    expect(screen.getByText('Give a reason for cancelling.')).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
    fill(/reason/i, ' Duplicate ')
    await user.click(button('Cancel request'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('cancel_farmer_disbursement_request', { _request_id: 'r1', _reason: 'Duplicate' })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('stays open and shows a refusal, such as approving your own request', async () => {
    rpc.mockResolvedValue(refusal('A different admin must approve'))
    const { user, onDone } = setup('approve')
    await user.click(button('Approve'))
    expect(await screen.findByText('A different admin must approve')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('warns the requester that someone else must approve', () => {
    setup('approve')
    expect(screen.getByText(/You requested this disbursement/)).toBeInTheDocument()
  })

  it('does not warn a different admin', () => {
    setup('approve', 'other')
    expect(screen.queryByText(/You requested this disbursement/)).not.toBeInTheDocument()
  })
})
