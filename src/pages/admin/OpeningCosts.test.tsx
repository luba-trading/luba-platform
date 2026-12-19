import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OpeningCosts from './OpeningCosts'

const db = vi.hoisted(() => ({ status: vi.fn(), holdings: vi.fn(), act: vi.fn() }))
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) => {
      if (name === 'get_cost_basis_status') return db.status()
      if (name === 'get_uncosted_holdings') return db.holdings()
      return db.act(name, args)
    },
  },
}))

const status = (over: Record<string, unknown> = {}) => ({
  policy: 'strict', opening_cost_recorded: false, uncosted_investors: 1, uncosted_grams: 50000,
  can_sell_uncosted: false, ...over,
})
const holding = {
  investor_id: 'inv-1', investor_name: 'Jane Akello', lot_id: 'lot-1', lot_code: 'LOT-7', commodity: 'Maize',
  grams_held: 50000, first_seen: '2026-11-02T08:00:00Z',
}

beforeEach(() => {
  db.status.mockReset().mockResolvedValue({ data: [status()], error: null })
  db.holdings.mockReset().mockResolvedValue({ data: [holding], error: null })
  db.act.mockReset().mockResolvedValue({ data: 1, error: null })
})

async function setup() {
  render(<OpeningCosts />)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await screen.findByText('Jane Akello')
  return user
}
const fillForm = (perKg: string, date: string, basis: string) => {
  const dialog = within(screen.getByRole('dialog'))
  fireEvent.change(dialog.getByLabelText('Cost per kilogram (UGX)'), { target: { value: perKg } })
  fireEvent.change(dialog.getByLabelText('Acquired on'), { target: { value: date } })
  fireEvent.change(dialog.getByLabelText('Where the figure came from'), { target: { value: basis } })
  return dialog
}

describe('OpeningCosts', () => {
  it('says how much produce has no recorded cost, and who holds it', async () => {
    await setup()
    expect(screen.getByText('1 investor hold 50 kg with no recorded cost.')).toBeInTheDocument()
    expect(screen.getByText(/50 kg · LOT-7 · Maize · held since/)).toBeInTheDocument()
  })

  it('explains the current policy in plain words', async () => {
    await setup()
    expect(screen.getByText(/cannot currently be sold, collected or written off/)).toBeInTheDocument()
    db.status.mockResolvedValue({ data: [status({ policy: 'provisional' })], error: null })
    render(<OpeningCosts />)
    expect(await screen.findByText(/at zero cost, which makes a sale look like pure profit/)).toBeInTheDocument()
  })

  it('says so when every holding has a cost', async () => {
    db.status.mockResolvedValue({ data: [status({ uncosted_investors: 0, uncosted_grams: 0, opening_cost_recorded: true })], error: null })
    db.holdings.mockResolvedValue({ data: [], error: null })
    render(<OpeningCosts />)
    expect(await screen.findByText('Every holding has a recorded cost.')).toBeInTheDocument()
    expect(screen.getByText('Opening costs marked complete')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Record cost' })).not.toBeInTheDocument()
  })

  it('records the whole held quantity, with the source of the figure, through set_opening_cost', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Record cost' }))
    const dialog = fillForm('1,200', '2026-10-01', 'March valuation by the Kampala hub')
    expect(dialog.getByText('Total cost UGX 60,000.')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Record cost' }))

    expect(db.act).toHaveBeenCalledWith('set_opening_cost', {
      _lot_id: 'lot-1', _investor_id: 'inv-1', _grams: 50000, _cost_ugx_per_kg: 1200,
      _acquired_on: '2026-10-01', _basis: 'March valuation by the Kampala hub',
    })
    expect(await screen.findByText(/Cost recorded for Jane Akello’s LOT-7/)).toBeInTheDocument()
  })

  it('rounds the total half-up, the way the database does', async () => {
    db.holdings.mockResolvedValue({ data: [{ ...holding, grams_held: 333 }], error: null })
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Record cost' }))
    // 333 g at UGX 1,500/kg is 499.5, which the database stores as 500.
    const dialog = fillForm('1,500', '2026-10-01', 'valuation')
    expect(dialog.getByText('Total cost UGX 500.')).toBeInTheDocument()
  })

  it('cannot save without a cost, a date and a source', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Record cost' }))
    const dialog = within(screen.getByRole('dialog'))
    const save = dialog.getByRole('button', { name: 'Record cost' })
    expect(save).toBeDisabled()
    fillForm('1200', '2026-10-01', '')
    expect(save).toBeDisabled()
    fillForm('1200', '', 'valuation')
    expect(save).toBeDisabled()
    fillForm('0', '2026-10-01', 'valuation')
    expect(save).toBeDisabled()
    expect(dialog.getByText('Enter a whole number above zero.')).toBeInTheDocument()
    fillForm('1200', '2026-10-01', 'valuation')
    expect(save).toBeEnabled()
  })

  it('refuses a date in the future', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Record cost' }))
    const dialog = fillForm('1200', '2999-01-01', 'valuation')
    expect(dialog.getByText('It cannot be in the future.')).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Record cost' })).toBeDisabled()
  })

  it('shows the database refusal and stays open', async () => {
    db.act.mockResolvedValue({ data: null, error: { message: 'Only a platform admin can record an opening cost' } })
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Record cost' }))
    const dialog = fillForm('1200', '2026-10-01', 'valuation')
    await user.click(dialog.getByRole('button', { name: 'Record cost' }))
    expect(await dialog.findByText(/Only a platform admin/)).toBeInTheDocument()
  })

  it('marks opening costs complete with a reason, through update_platform_settings', async () => {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Mark complete' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: 'Mark complete' })).toBeDisabled()
    await user.type(dialog.getByRole('textbox'), 'Costed from the March valuation')
    await user.click(dialog.getByRole('button', { name: 'Mark complete' }))
    expect(db.act).toHaveBeenCalledWith('update_platform_settings', {
      _changes: { opening_cost_recorded: true }, _note: 'Costed from the March valuation',
    })
  })

  it('can mark them not complete again', async () => {
    db.status.mockResolvedValue({ data: [status({ opening_cost_recorded: true })], error: null })
    render(<OpeningCosts />)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await user.click(await screen.findByRole('button', { name: 'Mark not complete' }))
    await user.type(within(screen.getByRole('dialog')).getByRole('textbox'), 'Found another batch')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark not complete' }))
    expect(db.act).toHaveBeenCalledWith('update_platform_settings', {
      _changes: { opening_cost_recorded: false }, _note: 'Found another batch',
    })
  })

  it('warns that storage loss skips uncosted produce until it is marked complete', async () => {
    await setup()
    expect(screen.getByText(/daily storage-loss job leaves produce with no recorded cost alone/)).toBeInTheDocument()
  })

  it('shows a load failure', async () => {
    db.status.mockResolvedValue({ data: null, error: { message: 'Not allowed' } })
    render(<OpeningCosts />)
    expect(await screen.findByText('Not allowed')).toBeInTheDocument()
  })
})
