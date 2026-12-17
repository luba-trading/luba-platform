import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, field, fill, ok, refusal, choose } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: RequestDialog } = await import('./RequestDialog')

const farmer = {
  farmer_id: 'f1', farmer_name: 'Okello', phone: '0772000000', hub_name: 'Gulu', grams_held: 0, priced_grams: 0,
  owed_ugx: 0, unpriced_lots: 0, account_balance: 300_000,
}

function setup() {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<RequestDialog farmer={farmer} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

describe('RequestDialog', () => {
  it.each(['', '0', '300001', '10.5', 'abc'])('will not request "%s"', (amount) => {
    setup()
    fill(/Amount/, amount)
    expect(button('Request payout')).toBeDisabled()
  })

  it('defaults to the whole balance by mobile money', async () => {
    const { user, onDone } = setup()
    await user.click(button('Request payout'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('request_farmer_payout', {
      _client_request_id: expect.any(String), _farmer_id: 'f1', _amount_ugx: 300_000, _method: 'mobile_money',
      _momo_network: 'MTN', _momo_number: '0772000000', _bank_name: null, _bank_account_name: null,
      _bank_account_number: null, _note: null,
    })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('needs full bank details, and drops the mobile money ones', async () => {
    const { user } = setup()
    await choose(user, 'Send by', 'Bank transfer')
    expect(button('Request payout')).toBeDisabled()
    fill(/^Bank/, 'Stanbic')
    fill(/Account number/, '9030001')
    await user.click(button('Request payout'))
    expect(rpc).toHaveBeenCalledWith('request_farmer_payout', expect.objectContaining({
      _method: 'bank', _momo_network: null, _momo_number: null, _bank_name: 'Stanbic',
      _bank_account_name: 'Okello', _bank_account_number: '9030001',
    }))
  })

  // Known gap: the id is made inside submit, so a retry after a lost reply looks like a new request
  // to the database. `it.fails` passes while the gap exists.
  it.fails('reuses one request id when retried after a failure', async () => {
    rpc.mockResolvedValueOnce(refusal('Failed to fetch'))
    const { user } = setup()
    await user.click(button('Request payout'))
    await screen.findByText('Failed to fetch')
    await user.click(button('Request payout'))
    expect(rpc.mock.calls[1][1]._client_request_id).toBe(rpc.mock.calls[0][1]._client_request_id)
  })

  it('stays open and shows a refusal', async () => {
    rpc.mockResolvedValue(refusal('There are already 300000 in unpaid requests'))
    const { user, onDone } = setup()
    await user.click(button('Request payout'))
    expect(await screen.findByText(/unpaid requests/)).toBeInTheDocument()
    expect(field(/Amount/)).toHaveValue('300000')
    expect(onDone).not.toHaveBeenCalled()
  })
})
