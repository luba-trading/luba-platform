import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, fill, ok, refusal } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
const hub = vi.hoisted(() => ({ id: 'hub-1' as string | null }))
vi.mock('../../../lib/supabase', () => ({
  supabase: {
    rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { hub_id: hub.id }, error: null }) }) }) }),
  },
}))
const { default: RecordAdvanceDialog } = await import('./RecordAdvanceDialog')

const farmer = {
  farmer_id: 'f1', farmer_name: 'Okello', phone: null, hub_name: 'Gulu', grams_held: 0, priced_grams: 0,
  owed_ugx: 0, unpriced_lots: 0, account_balance: 0,
}

function setup() {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<RecordAdvanceDialog farmers={[farmer]} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

const complete = (amount = '50000') => {
  fill('Amount (UGX)', amount)
  fill('Mobile number', ' 0772000000 ')
  fill(/Payment reference/, ' TX1 ')
}

beforeEach(() => { hub.id = 'hub-1'; rpc.mockReset().mockResolvedValue(ok) })

describe('RecordAdvanceDialog', () => {
  it.each([
    ['Amount (UGX)', '0', 'Enter a valid amount.'],
    [/Payment reference/, '  ', 'Enter the payment reference.'],
    ['Mobile number', '', 'Mobile money network and number are required.'],
  ])('refuses a bad %s without calling the database', async (label, value, message) => {
    const { user } = setup()
    complete()
    fill(label, value)
    await user.click(button('Submit request'))
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
  })

  it("only requests the advance, at the farmer's own hub", async () => {
    const { user, onDone } = setup()
    complete()
    await user.click(button('Submit request'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('request_consignment_advance', {
      _farmer_id: 'f1', _hub_id: 'hub-1', _amount_ugx: 50_000, _lot_id: null, _due_date: null, _method: 'mobile_money',
      _momo_network: 'MTN', _momo_number: '0772000000', _bank_name: null, _bank_account_number: null,
      _reference: 'TX1', _note: null,
    })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('stops if the farmer has no hub', async () => {
    hub.id = null
    const { user } = setup()
    complete()
    await user.click(button('Submit request'))
    expect(await screen.findByText('Farmer hub not found.')).toBeInTheDocument()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('stays open and shows a refusal', async () => {
    rpc.mockResolvedValue(refusal('Farmer not found'))
    const { user, onDone } = setup()
    complete()
    await user.click(button('Submit request'))
    expect(await screen.findByText('Farmer not found')).toBeInTheDocument()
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
