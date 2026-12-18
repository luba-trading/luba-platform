import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Receipt } from '../lib/types'

const hook = vi.hoisted(() => ({ rows: [] as Receipt[] }))
vi.mock('../lib/usePortfolio', () => ({
  useReceipts: () => ({ rows: hook.rows, loading: false, error: null }),
}))

const { default: Receipts } = await import('./Receipts')

const row = (over: Partial<Receipt>): Receipt => ({
  receipt_ref: 'LB-261218-000001', entry_type: 'trade_buy', amount_ugx: -88_000,
  memo: 'Buy 45 kg', posted_at: '2026-12-18T09:00:00Z', ...over,
})

describe('Receipts', () => {
  it('names a marketplace trade from the investor’s side', () => {
    hook.rows = [
      row({ receipt_ref: 'LB-261218-000002', entry_type: 'market_trade', amount_ugx: -46_460, memo: 'Investor-to-investor sale of 40 kg' }),
      row({ receipt_ref: 'LB-261218-000003', entry_type: 'market_trade', amount_ugx: 46_000, memo: 'Investor-to-investor sale of 40 kg' }),
    ]
    render(<MemoryRouter><Receipts /></MemoryRouter>)
    expect(screen.getByText('Bought on the marketplace')).toBeInTheDocument()
    expect(screen.getByText('Sold on the marketplace')).toBeInTheDocument()
  })

  it('can be searched when a marketplace trade is among the rows', async () => {
    hook.rows = [row({ entry_type: 'market_trade', amount_ugx: -46_460, receipt_ref: 'LB-261218-000002' }), row({})]
    const user = await userEvent.setup()
    render(<MemoryRouter><Receipts /></MemoryRouter>)
    await user.type(screen.getByRole('textbox'), 'marketplace')
    expect(screen.getByText('LB-261218-000002')).toBeInTheDocument()
    expect(screen.queryByText('LB-261218-000001')).not.toBeInTheDocument()
  })

  it('shows a neutral label rather than a blank for a ledger type it does not know', () => {
    hook.rows = [row({ entry_type: 'something_new' as Receipt['entry_type'] })]
    render(<MemoryRouter><Receipts /></MemoryRouter>)
    expect(screen.getByText('Transaction')).toBeInTheDocument()
  })
})
