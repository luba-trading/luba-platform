import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ReceiveDialog from './ReceiveDialog'

const db = vi.hoisted(() => ({ failure: false, empty: false, rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: (name: string, args?: unknown) => {
  if (name === 'list_farmers') return Promise.resolve({ data: [{ id: 'f1', full_name: 'Farmer One' }], error: null })
  if (name === 'list_agreement_term_options') return Promise.resolve({ data: db.empty ? [] : [
    { id: 'cash', field: 'payment', arrangement: 'outright', label: 'Cash on delivery', settlement: 'immediate', is_other: false },
    { id: 'cons', field: 'payment', arrangement: 'consignment', label: 'After sale', settlement: 'after_sale', is_other: false },
  ], error: db.failure ? { message: 'Network unavailable' } : null })
  return db.rpc(name, args)
} } }))

const show = () => render(<ReceiveDialog hub={{ id: 'h1', code: 'H1', name: 'Hub', district: null }}
  commodities={[{ id: 'c1', code: 'MZE', name: 'Maize' }]} onClose={vi.fn()} onDone={vi.fn()} />)

beforeEach(() => { db.failure = false; db.empty = false; db.rpc.mockReset().mockResolvedValue({ data: { lot_code: 'LOT-1' }, error: null }) })

describe('delivery payment terms', () => {
  it('requires an explicit term before recording an outright delivery', async () => {
    show(); const user = userEvent.setup()
    await user.type(screen.getByLabelText('Accepted'), '10')
    expect(screen.getByRole('button', { name: 'Record delivery' })).toBeDisabled()
    await user.click(await screen.findByRole('combobox', { name: /Payment terms/ }))
    await user.click(screen.getByRole('option', { name: 'Cash on delivery' }))
    await user.click(screen.getByRole('button', { name: 'Record delivery' }))
    expect(db.rpc).toHaveBeenCalledWith('receive_delivery', expect.objectContaining({ _payment_term_id: 'cash', _arrangement: 'outright' }))
  })
  it('does not reuse an outright term when switching to consignment', async () => {
    show(); const user = userEvent.setup()
    await user.type(screen.getByLabelText('Accepted'), '10')
    await user.click(await screen.findByRole('combobox', { name: /Payment terms/ }))
    await user.click(screen.getByRole('option', { name: 'Cash on delivery' }))
    await user.click(screen.getByRole('button', { name: 'Consignment' }))
    await user.click(screen.getByRole('combobox', { name: /Farmer \(owner\)/ }))
    await user.click(screen.getByRole('option', { name: 'Farmer One' }))
    expect(screen.getByRole('button', { name: 'Record delivery' })).toBeDisabled()
    await user.click(screen.getByRole('combobox', { name: /Payment terms/ }))
    await user.click(screen.getByRole('option', { name: 'After sale' }))
    await user.click(screen.getByRole('button', { name: 'Record delivery' }))
    expect(db.rpc).toHaveBeenCalledWith('receive_delivery', expect.objectContaining({ _payment_term_id: 'cons', _arrangement: 'consignment' }))
  })
  it('blocks recording and explains a failed terms lookup', async () => {
    db.failure = true; show()
    await userEvent.type(screen.getByLabelText('Accepted'), '10')
    expect(await screen.findByText(/Payment terms could not be loaded/)).toBeInTheDocument()
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Record delivery' })).toBeDisabled()
    expect(db.rpc).not.toHaveBeenCalled()
  })
  it('explains when no terms are available', async () => {
    db.empty = true; show()
    expect(await screen.findByText(/No payment terms are available/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Record delivery' })).toBeDisabled()
  })
})
