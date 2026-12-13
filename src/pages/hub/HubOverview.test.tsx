import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import HubOverview from './HubOverview'
import type { FarmerPayout, HubCollection, HubPayable, HubTransfer, StockSummaryRow } from '../../lib/types'

const HUB = 'hub-1'
const row = (over: Partial<StockSummaryRow>): StockSummaryRow =>
  ({ hub_id: HUB, commodity_id: 'c1', owner_kind: 'luba', state: 'available', grams: 1000, ...over })
const collection = (status: 'approved' | 'locked') => ({ id: status, status }) as unknown as HubCollection
const payable = (price: number | null) => ({ lot_id: String(price), price_per_kg: price }) as unknown as HubPayable
const transfer = (over: Record<string, unknown>) => ({ id: JSON.stringify(over), ...over }) as unknown as HubTransfer
const payout = (status: string, amount_ugx: number) => ({ id: status + amount_ugx, status, amount_ugx }) as unknown as FarmerPayout

function show(p: Partial<React.ComponentProps<typeof HubOverview>> = {}) {
  return render(
    <MemoryRouter>
      <HubOverview hubId={HUB} summary={[]} collections={[]} payables={[]} transfers={[]} payouts={[]} {...p} />
    </MemoryRouter>,
  )
}

describe('HubOverview', () => {
  it('says the hub is caught up when nothing needs doing', () => {
    show()
    expect(screen.getByText('You’re all caught up')).toBeInTheDocument()
  })

  it('separates collections ready to release from ones on hold', () => {
    show({ collections: [collection('approved'), collection('locked')] })
    expect(screen.getByText('Collections ready to release')).toBeInTheDocument()
    expect(screen.getByText('Collections on hold — do not release')).toBeInTheDocument()
  })

  it('counts only lots with no farmer price', () => {
    show({ payables: [payable(null), payable(900), payable(null)] })
    expect(screen.getByText('Lots with no farmer price yet').closest('a')).toHaveTextContent('2')
  })

  it('asks this hub to dispatch only its own approved transfers, and to receive only incoming ones in transit', () => {
    show({
      transfers: [
        transfer({ source_hub_id: HUB, destination_hub_id: 'x', status: 'approved' }),     // dispatch
        transfer({ source_hub_id: 'x', destination_hub_id: HUB, status: 'approved' }),     // not ours to dispatch
        transfer({ source_hub_id: 'x', destination_hub_id: HUB, status: 'in_transit' }),   // receive
        transfer({ source_hub_id: 'x', destination_hub_id: HUB, status: 'partially_received' }), // receive
        transfer({ source_hub_id: HUB, destination_hub_id: 'x', status: 'received' }),     // done
      ],
    })
    expect(screen.getByText('Transfers to dispatch').closest('a')).toHaveTextContent('1')
    expect(screen.getByText('Transfers on their way to you').closest('a')).toHaveTextContent('2')
  })

  it('totals only payouts still in progress, and keeps quarantined stock out of "for sale"', () => {
    show({
      summary: [row({ grams: 5000 }), row({ state: 'quarantined', grams: 2000 })],
      payouts: [payout('requested', 100_000), payout('approved', 50_000), payout('paid', 999_999)],
    })
    expect(screen.getByText('UGX 150,000')).toBeInTheDocument()
    expect(screen.getByText('2 requests')).toBeInTheDocument()
    expect(screen.getByText(/Luba, for sale · 5 kg/)).toBeInTheDocument()
    expect(screen.getByText(/Quarantined · 2 kg/)).toBeInTheDocument()
  })
})
