import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, fill, ok, refusal } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: ActionDialog } = await import('./ActionDialog')

const payout = {
  id: 'p1', status: 'approved' as const, amount_ugx: 300_000, farmer_name: 'Okello', destination: 'MTN 0772000000',
  approved_by_name: 'B', paid_by_name: null,
} as Parameters<typeof ActionDialog>[0]['payout']

function setup() {
  const onDone = vi.fn()
  const onStale = vi.fn()
  const user = userEvent.setup()
  render(<ActionDialog payout={payout} action="paid" me="me" onClose={vi.fn()} onDone={onDone} onStale={onStale} />)
  return { user, onDone, onStale }
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

// The approve and cancel paths are covered through the screen in FarmerPayouts.test.tsx.
describe('ActionDialog, marking a payout as sent', () => {
  it('records a trimmed reference once and reports done', async () => {
    const { user, onDone } = setup()
    fill('Mobile Money or bank reference', '  TX9  ')
    await user.click(button('Mark as sent'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('complete_farmer_payout', { _payout_id: 'p1', _reference: 'TX9', _note: null })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it.each([
    ['This payout is already paid', 1],
    ['This payout is not approved', 1],
    ['Network timeout', 0],
  ])('on "%s" asks the screen to reload %i time(s)', async (message, times) => {
    rpc.mockResolvedValue(refusal(message))
    const { user, onDone, onStale } = setup()
    fill('Mobile Money or bank reference', 'TX9')
    await user.click(button('Mark as sent'))
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(onStale).toHaveBeenCalledTimes(times)
    expect(onDone).not.toHaveBeenCalled()
  })
})
