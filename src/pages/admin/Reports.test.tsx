import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import Reports from './Reports'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: db.rpc,
    from: () => ({ select: () => Promise.resolve({ data: [], error: null }) }),
  },
}))

const tabs = [
  ['Inventory', 'report_inventory'], ['Revenue', 'report_revenue'], ['Stock movements', 'report_stock_movements'],
  ['Farmer settlements', 'report_farmer_settlements'], ['Executive summary', 'report_executive_summary'],
  ['KYC audit trail', 'report_kyc_audit'], ['Transaction log', 'report_transaction_log'],
  ['Notifications', 'report_notification_dispatch'], ['Bulk offers', 'report_bulk_offers'],
] as const

describe('admin reports', () => {
  it.each(tabs)('%s loads from %s and shows a refusal', async (label, fn) => {
    db.rpc.mockReset().mockResolvedValue({ data: null, error: { message: `refused ${fn}` } })
    render(<Reports />)
    await userEvent.click(screen.getByRole('tab', { name: label }))
    await waitFor(() => expect(db.rpc.mock.calls.map((c) => c[0])).toContain(fn))
    expect(await screen.findByText(`refused ${fn}`)).toBeTruthy()
  })
})
