import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import PlatformSettings from './PlatformSettings'

vi.mock('./OpeningCosts', () => ({ default: () => null }))

const db = vi.hoisted(() => ({ rpc: vi.fn(), row: vi.fn() }))
vi.mock('../../lib/supabase', () => ({
  supabase: { rpc: db.rpc, from: () => ({ select: () => ({ maybeSingle: () => db.row() }) }) },
}))

const row = {
  buying_enabled: true, selling_enabled: true, trade_fee_ugx: 1000, min_trade_grams: 1000,
  quote_ttl_seconds: 60, price_window_minutes: 30, deposits_enabled: true, momo_deposit_min_ugx: 1000,
  momo_deposit_max_ugx: 5_000_000, momo_deposit_intent_minutes: 60, withdrawals_enabled: true,
  withdrawal_fee_ugx: 0, withdrawal_min_ugx: 5000, withdrawal_max_ugx: 5_000_000,
  withdrawal_second_approval_ugx: 1_000_000, payout_destination_cooldown_hours: 24, payout_destination_max: 5,
  buybacks_enabled: true, buyback_fee_bps: 0, buyback_conditional_max_days: 14, marketplace_enabled: true,
  marketplace_fee_bps: 100, marketplace_fee_payer: 'buyer', marketplace_listing_days: 14, storage_charges_enabled: false,
  storage_loss_bps_per_month: 10, cost_release_policy: 'strict', notification_max_attempts: 5,
  updated_at: '2026-12-18T10:00:00Z',
}

beforeEach(() => {
  db.row.mockReset().mockResolvedValue({ data: row, error: null })
  db.rpc.mockReset().mockResolvedValue({ data: row, error: null })
})

async function setup() {
  render(<PlatformSettings />)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await screen.findByLabelText('Trade fee')
  return user
}
const review = () => screen.getByRole('button', { name: 'Review changes' })

describe('Platform settings', () => {
  it('shows the current values and has nothing to review', async () => {
    await setup()
    expect(screen.getByLabelText('Trade fee')).toHaveValue('1000')
    expect(screen.getByLabelText('Withdrawals open')).toBeChecked()
    expect(screen.getByText('No changes.')).toBeInTheDocument()
    expect(review()).toBeDisabled()
  })

  it('shows a load failure', async () => {
    db.row.mockResolvedValue({ data: null, error: { message: 'permission denied' } })
    render(<PlatformSettings />)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })

  it('sends only what changed, with the reason', async () => {
    const user = await setup()
    fireEvent.change(screen.getByLabelText('Trade fee'), { target: { value: '1,500' } })
    await user.click(review())
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/UGX 1,000 → UGX 1,500/)).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
    await user.type(dialog.getByLabelText('Why are you changing this?'), 'Fee review')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(db.rpc).toHaveBeenCalledWith('update_platform_settings', {
      _changes: { trade_fee_ugx: 1500 }, _note: 'Fee review',
    })
    expect(await screen.findByText(/Settings saved/)).toBeInTheDocument()
  })

  it('warns before deposits are switched off', async () => {
    const user = await setup()
    await user.click(screen.getByLabelText('Mobile Money deposits open'))
    await user.click(review())
    expect(within(screen.getByRole('dialog')).getByText(/Payments already on their way are still credited/))
      .toBeInTheDocument()
  })

  it('does not warn when a switch is turned back on', async () => {
    db.row.mockResolvedValue({ data: { ...row, withdrawals_enabled: false }, error: null })
    render(<PlatformSettings />)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.click(await screen.findByLabelText('Withdrawals open'))
    await user.click(review())
    expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument()
  })

  it('blocks review while an entry is invalid and says why', async () => {
    await setup()
    fireEvent.change(screen.getByLabelText('Quote lifetime'), { target: { value: '5' } })
    expect(screen.getByText('Enter a whole number from 10 to 600.')).toBeInTheDocument()
    expect(screen.getByText('Fix the highlighted settings to continue.')).toBeInTheDocument()
    expect(review()).toBeDisabled()
  })

  it('edits a fee as a percentage and saves it as basis points', async () => {
    const user = await setup()
    expect(screen.getByLabelText('Marketplace fee')).toHaveValue('1')
    expect(screen.queryByText(/bps/)).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Marketplace fee'), { target: { value: '2.5' } })
    await user.click(review())
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByText(/1% → 2\.5%/)).toBeInTheDocument()
    await user.type(dialog.getByLabelText('Why are you changing this?'), 'Fee review')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(db.rpc).toHaveBeenCalledWith('update_platform_settings', {
      _changes: { marketplace_fee_bps: 250 }, _note: 'Fee review',
    })
  })

  it('refuses a fee over 10% or with more than two decimals', async () => {
    await setup()
    fireEvent.change(screen.getByLabelText('Marketplace fee'), { target: { value: '12' } })
    expect(screen.getByText(/Enter a percentage from 0 to 10/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Marketplace fee'), { target: { value: '1.255' } })
    expect(screen.getByText(/Enter a percentage from 0 to 10/)).toBeInTheDocument()
    expect(review()).toBeDisabled()
  })

  it('discards edits', async () => {
    const user = await setup()
    fireEvent.change(screen.getByLabelText('Trade fee'), { target: { value: '9000' } })
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByLabelText('Trade fee')).toHaveValue('1000')
  })

  it('keeps the dialog open and shows the database refusal', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'new row violates check constraint' } })
    const user = await setup()
    fireEvent.change(screen.getByLabelText('Trade fee'), { target: { value: '2000' } })
    await user.click(review())
    const dialog = within(screen.getByRole('dialog'))
    await user.type(dialog.getByLabelText('Why are you changing this?'), 'x')
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByText(/violates check constraint/)).toBeInTheDocument()
    expect(screen.queryByText(/Settings saved/)).not.toBeInTheDocument()
  })
})
