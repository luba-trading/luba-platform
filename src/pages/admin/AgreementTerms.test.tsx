import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import AgreementTerms from './AgreementTerms'

const db = vi.hoisted(() => ({ rows: [] as unknown[], act: vi.fn() }))
vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: (name: string, args?: unknown) =>
      name === 'list_agreement_term_options' ? Promise.resolve({ data: db.rows, error: null }) : db.act(name, args),
    from: () => ({ select: () => ({ order: () => Promise.resolve({ data: [{ id: 'c1', name: 'Maize' }], error: null }) }) }),
  },
}))

const opt = (over: Record<string, unknown>) => ({
  id: 'o1', field: 'payment', arrangement: 'outright', commodity_id: null, commodity_name: null,
  label: 'Cash on delivery', settlement: 'immediate', credit_days: null, is_other: false, sort_order: 10, is_active: true,
  ...over,
})
const ROWS = [
  opt({}),
  opt({ id: 'o2', label: 'Credit 30 days', settlement: 'credit', credit_days: 30, sort_order: 50 }),
  opt({ id: 'o3', label: 'Other (specify)', settlement: null, is_other: true, sort_order: 900 }),
  opt({ id: 'o4', label: 'Mobile Money on delivery', is_active: false, sort_order: 20 }),
  opt({ id: 'q1', field: 'quality', arrangement: null, label: 'Standard grade', settlement: null }),
  opt({ id: 'd1', field: 'delivery', arrangement: null, label: 'Delivered to hub by farmer', settlement: null }),
]

const row = (name: string) => screen.getByRole('row', { name: new RegExp(name) })

describe('agreement terms', () => {
  beforeEach(() => {
    db.rows = ROWS
    db.act.mockReset().mockResolvedValue({ error: null })
  })

  it('asks for retired options too, and shows each list with what its options do', async () => {
    render(<AgreementTerms />)
    expect(await screen.findByText('Credit 30 days')).toBeTruthy()
    expect(within(row('Credit 30 days')).getByText(/On credit \(30 days\)/)).toBeTruthy()
    expect(within(row('Mobile Money')).getByText('Retired')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Quality terms' })).getByText('Standard grade')).toBeTruthy()
    expect(within(screen.getByRole('region', { name: 'Delivery terms' })).getByText('Delivered to hub by farmer')).toBeTruthy()
  })

  it('never offers to retire "Other (specify)", only to move it', async () => {
    render(<AgreementTerms />)
    await screen.findByText('Credit 30 days')
    const other = within(row('Other \\(specify\\)'))
    expect(other.getByText('Always on')).toBeTruthy()
    expect(other.queryByRole('button', { name: 'Retire' })).toBeNull()
    expect(other.getByRole('button', { name: 'Move' })).toBeTruthy()
  })

  it('adds a credit option with its days', async () => {
    render(<AgreementTerms />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add payment option' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: 'Add option' })).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('textbox', { name: /Name/ }), 'Credit 60 days')
    await user.click(dialog.getByRole('combobox', { name: 'What it does' }))
    await user.click(screen.getByRole('option', { name: 'On credit' }))
    expect(dialog.getByRole('button', { name: 'Add option' })).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('spinbutton', { name: /Credit days/ }), '60')
    await user.click(dialog.getByRole('button', { name: 'Add option' }))
    expect(db.act).toHaveBeenCalledWith('save_agreement_term_option', {
      _id: null, _field: 'payment', _arrangement: 'outright', _commodity_id: null, _label: 'Credit 60 days',
      _settlement: 'credit', _credit_days: 60, _sort_order: 100,
    })
  })

  it('keeps what a payment option does when it is renamed', async () => {
    render(<AgreementTerms />)
    const user = userEvent.setup()
    await screen.findByText('Credit 30 days')
    await user.click(within(row('Credit 30 days')).getByRole('button', { name: 'Edit' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('combobox', { name: 'What it does' }).getAttribute('aria-disabled')).toBe('true')
    const name = dialog.getByRole('textbox', { name: /Name/ })
    await user.clear(name)
    await user.type(name, 'Credit 30 days (approved farmers)')
    await user.click(dialog.getByRole('button', { name: 'Save changes' }))
    expect(db.act).toHaveBeenCalledWith('save_agreement_term_option', {
      _id: 'o2', _field: 'payment', _arrangement: 'outright', _commodity_id: null,
      _label: 'Credit 30 days (approved farmers)', _settlement: 'credit', _credit_days: 30, _sort_order: 50,
    })
  })

  it('retires only after a confirmation, and restores without one', async () => {
    render(<AgreementTerms />)
    const user = userEvent.setup()
    await screen.findByText('Credit 30 days')
    await user.click(within(row('Credit 30 days')).getByRole('button', { name: 'Retire' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
    expect(db.act).not.toHaveBeenCalled()
    await user.click(within(row('Credit 30 days')).getByRole('button', { name: 'Retire' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retire' }))
    expect(db.act).toHaveBeenCalledWith('set_agreement_term_option_active', { _id: 'o2', _active: false })
    await user.click(within(row('Mobile Money')).getByRole('button', { name: 'Restore' }))
    expect(db.act).toHaveBeenCalledWith('set_agreement_term_option_active', { _id: 'o4', _active: true })
  })

  it('shows the database refusal, and a plain message for a duplicate name', async () => {
    db.act.mockResolvedValue({ error: { message: 'duplicate key value violates unique constraint "agreement_term_options_label_uidx"' } })
    render(<AgreementTerms />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add delivery option' }))
    const dialog = within(screen.getByRole('dialog'))
    await user.type(dialog.getByRole('textbox', { name: /Name/ }), 'Delivered to hub by farmer')
    await user.click(dialog.getByRole('button', { name: 'Add option' }))
    expect(await dialog.findByText('An option with that name already exists in this list.')).toBeTruthy()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})
