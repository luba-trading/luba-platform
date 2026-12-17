import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, fill, ok, refusal } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: RequestObligationPaymentDialog } = await import('./RequestObligationPaymentDialog')

const obligation = {
  id: 'ob-1', kind: 'outright_credit', farmer_name: 'Okello', outstanding_ugx: 120_000,
} as Parameters<typeof RequestObligationPaymentDialog>[0]['obligation']

function setup() {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<RequestObligationPaymentDialog obligation={obligation} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

const complete = (amount = '120000') => {
  fill('Amount (UGX)', amount)
  fill('Mobile number', '0772000000')
  fill(/Payment reference/, 'TX1')
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

describe('RequestObligationPaymentDialog', () => {
  it.each([['0', 'Enter a valid amount.'], ['120001', 'Amount exceeds outstanding balance.']])(
    'refuses an amount of %s', async (amount, message) => {
      const { user } = setup()
      complete(amount)
      await user.click(button('Submit request'))
      expect(screen.getByText(message)).toBeInTheDocument()
      expect(rpc).not.toHaveBeenCalled()
    })

  it('requests a payment of up to the outstanding balance', async () => {
    const { user, onDone } = setup()
    complete()
    await user.click(button('Submit request'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('request_farmer_obligation_payment', {
      _obligation_id: 'ob-1', _amount_ugx: 120_000, _method: 'mobile_money', _momo_network: 'MTN',
      _momo_number: '0772000000', _bank_name: null, _bank_account_number: null, _reference: 'TX1', _note: null,
    })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('stays open and shows a refusal', async () => {
    rpc.mockResolvedValue(refusal('This obligation is already settled'))
    const { user, onDone } = setup()
    complete()
    await user.click(button('Submit request'))
    expect(await screen.findByText('This obligation is already settled')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  // Known gap: amounts are whole shillings, but a fraction is silently rounded instead of refused.
  it.fails('refuses a fraction of a shilling', async () => {
    const { user } = setup()
    complete('1000.6')
    await user.click(button('Submit request'))
    expect(rpc).not.toHaveBeenCalled()
  })
})
