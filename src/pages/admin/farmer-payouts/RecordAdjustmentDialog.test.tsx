import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, fill, ok, refusal, choose } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: RecordAdjustmentDialog } = await import('./RecordAdjustmentDialog')

const farmer = (id: string, name: string) => ({
  farmer_id: id, farmer_name: name, phone: null, hub_name: 'Gulu', grams_held: 0, priced_grams: 0,
  owed_ugx: 0, unpriced_lots: 0, account_balance: 100_000,
})

function setup() {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<RecordAdjustmentDialog farmers={[farmer('f1', 'Okello'), farmer('f2', 'Akello')]} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

describe('RecordAdjustmentDialog', () => {
  it.each(['', '0', '-500', '10.5', 'abc'])('will not record an amount of "%s"', (amount) => {
    setup()
    fill('Amount (UGX)', amount)
    fill(/Description/, 'Bags')
    expect(button('Record adjustment')).toBeDisabled()
  })

  it('will not record without a description', () => {
    setup()
    fill('Amount (UGX)', '5000')
    fill(/Description/, '   ')
    expect(button('Record adjustment')).toBeDisabled()
  })

  it('records a commission deduction against the first farmer by default', async () => {
    const { user, onDone } = setup()
    fill('Amount (UGX)', '12,500')
    fill(/Description/, ' Handling ')
    await user.click(button('Record adjustment'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('record_farmer_settlement_adjustment', {
      _farmer_id: 'f1', _kind: 'commission', _amount_ugx: 12_500, _description: 'Handling',
      _lot_id: null, _hub_id: null, _reference: null,
    })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('sends the chosen farmer and a credit, which adds to what is owed', async () => {
    const { user } = setup()
    await choose(user, 'Farmer', 'Akello')
    await choose(user, 'Type', /Other credit/)
    fill('Amount (UGX)', '3000')
    fill(/Description/, 'Correction')
    fill('Reference (optional)', ' ADJ-1 ')
    await user.click(button('Record adjustment'))
    expect(rpc).toHaveBeenCalledWith('record_farmer_settlement_adjustment',
      expect.objectContaining({ _farmer_id: 'f2', _kind: 'other_credit', _amount_ugx: 3000, _reference: 'ADJ-1' }))
  })

  it('stays open and shows a refusal', async () => {
    rpc.mockResolvedValue(refusal('Only platform admins can record settlement adjustments'))
    const { user, onDone } = setup()
    fill('Amount (UGX)', '1')
    fill(/Description/, 'x')
    await user.click(button('Record adjustment'))
    expect(await screen.findByText(/Only platform admins/)).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })
})
