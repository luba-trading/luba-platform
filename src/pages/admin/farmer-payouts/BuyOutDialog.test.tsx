import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { button, field, fill, ok, refusal, choose } from './testKit'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
const { default: BuyOutDialog } = await import('./BuyOutDialog')

const lot = (over = {}) => ({
  lot_id: 'lot-1', lot_code: 'GUL-001', farmer_id: 'f1', farmer_name: 'Okello', farmer_phone: null,
  commodity: 'Maize', held_grams: 100_000, price_per_kg: 1_200, price_agreed_on: null, owed_ugx: 120_000,
  delivered_at: '2026-12-01T00:00:00Z', ...over,
})

function setup(lots = [lot()]) {
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(<BuyOutDialog lots={lots} onClose={vi.fn()} onDone={onDone} />)
  return { user, onDone }
}

beforeEach(() => { rpc.mockReset().mockResolvedValue(ok) })

describe('BuyOutDialog', () => {
  it.each(['', '0', '-1', 'abc', '100.001'])('will not buy a quantity of "%s" kg', (kg) => {
    setup()
    fill('Quantity (kg)', kg)
    expect(button('Buy out')).toBeDisabled()
  })

  it.each(['-1', '101', 'abc'])('will not accept a commission of "%s" percent', (pct) => {
    setup()
    fill('Quantity (kg)', '10')
    fill('Commission (%)', pct)
    expect(screen.getByText('Enter 0 to 100.')).toBeInTheDocument()
    expect(button('Buy out')).toBeDisabled()
  })

  it('shows the same rounded figures the database will post', () => {
    // (1,001 g x 1,500 + 500) / 1000 = 1,502; 2.5% of that rounds to 38.
    setup([lot({ price_per_kg: 1_500 })])
    fill('Quantity (kg)', '1.001')
    fill('Commission (%)', '2.5')
    expect(screen.getByRole('alert')).toHaveTextContent(/UGX 1,502.*UGX 38.*UGX 1,464/)
  })

  it('sends whole grams with the commission and note, then reports done', async () => {
    const { user, onDone } = setup()
    fill('Quantity (kg)', '12.5')
    fill('Commission (%)', '5')
    fill('Commission note (optional)', '  Handling  ')
    await user.click(button('Buy out'))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('buy_out_consignment', {
      _lot_id: 'lot-1', _grams: 12_500, _note: null, _commission_percent: 5, _commission_note: 'Handling',
    })
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('clears the quantity when the lot changes, so it is not applied to another lot', async () => {
    const { user } = setup([lot(), lot({ lot_id: 'lot-2', lot_code: 'GUL-002' })])
    fill('Quantity (kg)', '10')
    await choose(user, 'Lot', /GUL-002/)
    expect(field('Quantity (kg)')).toHaveValue('')
    expect(button('Buy out')).toBeDisabled()
  })

  it('stays open and shows why the database refused', async () => {
    rpc.mockResolvedValue(refusal('This lot has no agreed price'))
    const { user, onDone } = setup()
    fill('Quantity (kg)', '10')
    await user.click(button('Buy out'))
    expect(await screen.findByText('This lot has no agreed price')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
  })

  it('cannot be submitted twice while the first call is in flight', async () => {
    rpc.mockReturnValue(new Promise(() => {}))
    const { user } = setup()
    fill('Quantity (kg)', '10')
    await user.click(button('Buy out'))
    await waitFor(() => expect(button('Saving…')).toBeDisabled())
    expect(button('Cancel')).toBeDisabled()
  })
})
