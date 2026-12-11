import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Hub, TradeQuote } from '../lib/types'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }))

const { default: TradeDialog } = await import('./TradeDialog')

const hub: Hub = { id: 'hub-1', code: 'MBL', name: 'Mbale Hub', district: 'Mbale' }

const quote = (over: Partial<TradeQuote> = {}): TradeQuote => ({
  id: 'quote-1', side: 'buy', commodity_id: 'maize', hub_id: 'hub-1', grams: 12500,
  price_per_kg_ugx: 1200, gross_ugx: 15000, fee_ugx: 1000, net_ugx: 16000,
  expires_at: new Date(Date.now() + 60_000).toISOString(), ...over,
})

function setup(side: 'buy' | 'sell' = 'buy', maxGrams = 50_000) {
  const onClose = vi.fn()
  const onDone = vi.fn()
  const user = userEvent.setup()
  render(
    <TradeDialog
      open side={side} commodityId="maize" commodityName="Maize" hubs={[hub]}
      maxGramsByHub={{ 'hub-1': maxGrams }} onClose={onClose} onDone={onDone}
    />,
  )
  return { user, onClose, onDone }
}

beforeEach(() => rpc.mockReset())

describe('TradeDialog', () => {
  it('will not ask for a price until the quantity is positive and within what is available', async () => {
    const { user } = setup('buy', 50_000)
    const getPrice = screen.getByRole('button', { name: 'Get price' })
    expect(getPrice).toBeDisabled()

    await user.type(screen.getByLabelText('Quantity (kg)'), '51')
    expect(screen.getByText('More than is available')).toBeInTheDocument()
    expect(getPrice).toBeDisabled()

    await user.clear(screen.getByLabelText('Quantity (kg)'))
    await user.type(screen.getByLabelText('Quantity (kg)'), '50')
    expect(getPrice).toBeEnabled()
  })

  it('asks for a quote in whole grams', async () => {
    rpc.mockResolvedValueOnce({ data: quote(), error: null })
    const { user } = setup()

    await user.type(screen.getByLabelText('Quantity (kg)'), '12.5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))

    expect(rpc).toHaveBeenCalledWith('create_trade_quote', {
      _side: 'buy', _commodity_id: 'maize', _hub_id: 'hub-1', _grams: 12500,
    })
    expect(await screen.findByText('You pay')).toBeInTheDocument()
    expect(screen.getByText('UGX 16,000')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Confirm purchase' })).toBeEnabled()
  })

  it('shows the server message when a quote is refused', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Buying is restricted on this account' } })
    const { user } = setup()

    await user.type(screen.getByLabelText('Quantity (kg)'), '5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))

    expect(await screen.findByText('Buying is restricted on this account')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm purchase' })).not.toBeInTheDocument()
  })

  it('executes exactly the quote it was given, then shows the receipt reference', async () => {
    rpc
      .mockResolvedValueOnce({ data: quote(), error: null })            // create_trade_quote
      .mockResolvedValueOnce({ data: 'entry-9', error: null })          // execute_trade_quote
      .mockResolvedValueOnce({ data: 'LB-261212-000007', error: null }) // receipt_ref
    const { user, onDone } = setup()

    await user.type(screen.getByLabelText('Quantity (kg)'), '12.5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))
    await user.click(await screen.findByRole('button', { name: 'Confirm purchase' }))

    expect(rpc).toHaveBeenNthCalledWith(2, 'execute_trade_quote', { _quote_id: 'quote-1' })
    expect(rpc).toHaveBeenNthCalledWith(3, 'receipt_ref', { _entry_id: 'entry-9' })
    expect(await screen.findByText('LB-261212-000007')).toBeInTheDocument()
    expect(screen.getByText('Bought 12.5 kg of Maize.')).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('falls back to the receipts list when no reference can be derived', async () => {
    rpc
      .mockResolvedValueOnce({ data: quote(), error: null })
      .mockResolvedValueOnce({ data: 'entry-9', error: null })
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({
        data: [
          { entry_type: 'deposit', receipt_ref: 'LB-OTHER' },
          { entry_type: 'trade_buy', receipt_ref: 'LB-261212-000008' },
        ],
        error: null,
      })
    const { user } = setup()

    await user.type(screen.getByLabelText('Quantity (kg)'), '12.5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))
    await user.click(await screen.findByRole('button', { name: 'Confirm purchase' }))

    expect(await screen.findByText('LB-261212-000008')).toBeInTheDocument()
    expect(screen.queryByText('LB-OTHER')).not.toBeInTheDocument()
  })

  it('returns to the quantity form when the trade is refused, and does not report success', async () => {
    rpc
      .mockResolvedValueOnce({ data: quote(), error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'Quote has expired' } })
    const { user, onDone } = setup()

    await user.type(screen.getByLabelText('Quantity (kg)'), '12.5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))
    await user.click(await screen.findByRole('button', { name: 'Confirm purchase' }))

    expect(await screen.findByText('Quote has expired')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.queryByText(/Bought/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Get price' })).toBeInTheDocument()
  })

  it('offers a fresh price instead of Confirm once the quote has expired', async () => {
    rpc.mockResolvedValueOnce({
      data: quote({ expires_at: new Date(Date.now() - 1000).toISOString() }), error: null,
    })
    const { user } = setup()

    await user.type(screen.getByLabelText('Quantity (kg)'), '12.5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))

    await waitFor(() =>
      expect(screen.getByText('This price has expired. Get a new price to continue.')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: 'Confirm purchase' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Get price' })).toBeInTheDocument()
  })

  it('uses sale wording and the holding limit when selling', async () => {
    rpc.mockResolvedValueOnce({ data: quote({ side: 'sell' }), error: null })
    const { user } = setup('sell', 20_000)

    expect(screen.getByText('You hold: 20 kg')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Quantity (kg)'), '12.5')
    await user.click(screen.getByRole('button', { name: 'Get price' }))

    expect(rpc).toHaveBeenCalledWith('create_trade_quote', expect.objectContaining({ _side: 'sell' }))
    expect(await screen.findByRole('button', { name: 'Confirm sale' })).toBeInTheDocument()
    expect(screen.getByText('You receive')).toBeInTheDocument()
  })
})
