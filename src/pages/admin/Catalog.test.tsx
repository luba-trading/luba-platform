import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Catalog from './Catalog'

const db = vi.hoisted(() => ({
  rows: [] as unknown[], insert: vi.fn(), update: vi.fn(), eq: vi.fn(), failure: null as string | null,
}))
vi.mock('../../lib/supabase', () => ({
  supabase: { from: (table: string) => ({
    select: () => ({ order: async () => ({ data: db.rows, error: db.failure ? { message: db.failure } : null }) }),
    insert: (v: unknown) => db.insert(table, v),
    update: (v: unknown) => { db.update(table, v); return { eq: db.eq } },
  }) },
}))

function show(kind: 'hubs' | 'commodities') {
  return render(<MemoryRouter><Catalog kind={kind} /></MemoryRouter>)
}
beforeEach(() => {
  db.rows = []; db.failure = null
  db.insert.mockReset().mockResolvedValue({ error: null })
  db.update.mockReset(); db.eq.mockReset().mockResolvedValue({ error: null })
})
describe('admin master records', () => {
  it('creates a hub with a normalised code and optional district', async () => {
    show('hubs'); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add hub' }))
    const d = within(screen.getByRole('dialog'))
    expect(d.getByRole('button', { name: 'Save hub' })).toBeDisabled()
    await user.type(d.getByLabelText(/Name/), 'Kampala hub')
    await user.type(d.getByLabelText(/Short code/), 'kla-1')
    await user.type(d.getByLabelText(/District/), 'Kampala')
    await user.click(d.getByRole('button', { name: 'Save hub' }))
    expect(db.insert).toHaveBeenCalledWith('hubs', { name: 'Kampala hub', code: 'KLA-1', district: 'Kampala', is_active: true })
    expect(await screen.findByText('Hub added.')).toBeInTheDocument()
  })
  it('creates commodities closed for trading', async () => {
    show('commodities'); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add commodity' }))
    const d = within(screen.getByRole('dialog'))
    await user.type(d.getByLabelText(/Name/), 'Soya')
    await user.type(d.getByLabelText(/Short code/), 'soya')
    await user.click(d.getByRole('button', { name: 'Save commodity' }))
    expect(db.insert).toHaveBeenCalledWith('commodities', { name: 'Soya', code: 'SOYA', is_active: false })
    expect(await screen.findByText(/Trading is closed until/)).toBeInTheDocument()
  })
  it('keeps codes immutable while editing', async () => {
    db.rows = [{ id: 'h1', code: 'JIN', name: 'Jinja', district: 'Jinja', is_active: true }]
    show('hubs'); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Edit Jinja' }))
    const d = within(screen.getByRole('dialog'))
    expect(d.getByLabelText(/Short code/)).toBeDisabled()
    await user.clear(d.getByLabelText(/Name/)); await user.type(d.getByLabelText(/Name/), 'Jinja Central')
    await user.click(d.getByRole('button', { name: 'Save hub' }))
    expect(db.update).toHaveBeenCalledWith('hubs', { name: 'Jinja Central', district: 'Jinja' })
    expect(db.eq).toHaveBeenCalledWith('id', 'h1')
  })
  it('requires confirmation before deactivating a hub', async () => {
    db.rows = [{ id: 'h1', code: 'JIN', name: 'Jinja', district: null, is_active: true }]
    show('hubs'); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Deactivate Jinja' }))
    expect(db.update).not.toHaveBeenCalled()
    const d = within(screen.getByRole('dialog'))
    expect(d.getByText(/does not move stock/)).toBeInTheDocument()
    await user.click(d.getByRole('button', { name: 'Deactivate hub' }))
    expect(db.update).toHaveBeenCalledWith('hubs', { is_active: false })
    expect(db.eq).toHaveBeenCalledWith('id', 'h1')
  })
  it('shows database failures without claiming a save succeeded', async () => {
    db.insert.mockResolvedValue({ error: { message: 'duplicate code' } })
    show('commodities'); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add commodity' }))
    const d = within(screen.getByRole('dialog'))
    await user.type(d.getByLabelText(/Name/), 'Maize')
    await user.type(d.getByLabelText(/Short code/), 'MAIZE')
    await user.click(d.getByRole('button', { name: 'Save commodity' }))
    expect(await screen.findByText('duplicate code')).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
