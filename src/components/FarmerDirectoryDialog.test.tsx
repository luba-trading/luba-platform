import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import FarmerDirectoryDialog from './FarmerDirectoryDialog'

const db = vi.hoisted(() => ({ rpc: vi.fn(), result: vi.fn(), eq: vi.fn() }))
vi.mock('../lib/supabase', () => {
  // select().order().limit() then an optional .eq(): every step returns the same awaitable chain.
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.order = () => chain
  chain.limit = () => chain
  chain.eq = (...a: unknown[]) => { db.eq(...a); return chain }
  chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(db.result()).then(res, rej)
  return { supabase: { rpc: db.rpc, from: () => chain } }
})

const amina = { id: 'f1', full_name: 'Amina Nakato', phone: '256772123456', village: 'Kisoro', district: 'Kabale', hub_id: 'h1', hubs: { name: 'Kabale hub' } }
const peter = { id: 'f2', full_name: 'Peter Okello', phone: null, village: null, district: null, hub_id: 'h2', hubs: { name: 'Gulu hub' } }

beforeEach(() => {
  db.eq.mockReset()
  db.result.mockReset().mockReturnValue({ data: [amina, peter], error: null })
  db.rpc.mockReset().mockResolvedValue({ data: null, error: null })
})

async function setup(props: Partial<Parameters<typeof FarmerDirectoryDialog>[0]> = {}) {
  const onClose = vi.fn()
  const onChanged = vi.fn()
  render(<FarmerDirectoryDialog canEditPhone={false} onClose={onClose} onChanged={onChanged} {...props} />)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await screen.findByText('Amina Nakato')
  return { user, onClose, onChanged }
}
const save = () => screen.getByRole('button', { name: /^(Save|Saving…)$/ })

describe('FarmerDirectoryDialog', () => {
  it('lists farmers with their number, place and, for an admin, the hub', async () => {
    await setup()
    expect(screen.getByText('0772 123 456 · Kisoro · Kabale · Kabale hub')).toBeInTheDocument()
    expect(screen.getByText('No number · Gulu hub')).toBeInTheDocument()
  })

  it('limits the list to one hub and leaves the hub name off', async () => {
    await setup({ hubId: 'h1' })
    expect(db.eq).toHaveBeenCalledWith('hub_id', 'h1')
    expect(screen.getByText('0772 123 456 · Kisoro · Kabale')).toBeInTheDocument()
  })

  it('finds a farmer by name, village, or a number typed either way', async () => {
    const { user } = await setup()
    const box = screen.getByLabelText('Search by name, village or number')
    await user.type(box, 'okello')
    expect(screen.queryByText('Amina Nakato')).not.toBeInTheDocument()
    expect(screen.getByText('Peter Okello')).toBeInTheDocument()

    fireEvent.change(box, { target: { value: '0772 123' } })
    expect(screen.getByText('Amina Nakato')).toBeInTheDocument()
    expect(screen.queryByText('Peter Okello')).not.toBeInTheDocument()

    fireEvent.change(box, { target: { value: 'kisoro' } })
    expect(screen.getByText('Amina Nakato')).toBeInTheDocument()
  })

  it('says so when nobody matches', async () => {
    await setup()
    fireEvent.change(screen.getByLabelText('Search by name, village or number'), { target: { value: 'zzz' } })
    expect(screen.getByText('No farmer matches that search.')).toBeInTheDocument()
  })

  it('shows a load failure', async () => {
    db.result.mockReturnValue({ data: null, error: { message: 'permission denied' } })
    render(<FarmerDirectoryDialog canEditPhone={false} onClose={vi.fn()} />)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })

  it('cannot save until something has changed', async () => {
    const { user } = await setup()
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    expect(save()).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Village'), { target: { value: 'Kanungu' } })
    expect(save()).toBeEnabled()
  })

  it('lets a hub manager correct the name and place but not the number, and sends the stored number back', async () => {
    const { user, onChanged } = await setup({ canEditPhone: false })
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    expect(screen.getByLabelText('Mobile number')).toBeDisabled()
    expect(screen.getByText(/Only a platform admin can change a farmer’s number/)).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Amina Nakato Mugisha' } })
    await user.click(save())

    expect(db.rpc).toHaveBeenCalledWith('update_farmer', {
      _farmer_id: 'f1', _full_name: 'Amina Nakato Mugisha', _phone: '256772123456',
      _village: 'Kisoro', _district: 'Kabale',
    })
    expect(await screen.findByText('Amina Nakato Mugisha was updated.')).toBeInTheDocument()
    expect(onChanged).toHaveBeenCalled()
  })

  it('lets an admin change the number, and says why to be careful', async () => {
    const { user } = await setup({ canEditPhone: true })
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    expect(screen.getByText(/Payouts are sent to this number/)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '0701 555 000' } })
    await user.click(save())
    expect(db.rpc).toHaveBeenCalledWith('update_farmer', expect.objectContaining({ _phone: '0701 555 000' }))
  })

  it('removes a number only when an admin clears it', async () => {
    const { user } = await setup({ canEditPhone: true })
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '' } })
    await user.click(save())
    expect(db.rpc).toHaveBeenCalledWith('update_farmer', expect.objectContaining({ _phone: null }))
  })

  it('empties village and district rather than sending blanks', async () => {
    const { user } = await setup()
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    fireEvent.change(screen.getByLabelText('Village'), { target: { value: '  ' } })
    await user.click(save())
    expect(db.rpc).toHaveBeenCalledWith('update_farmer', expect.objectContaining({ _village: null }))
  })

  it('shows the database refusal and stays on the form', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'A farmer with this phone number is already registered' } })
    const { user } = await setup({ canEditPhone: true })
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '0701555000' } })
    await user.click(save())
    expect(await screen.findByText(/already registered/)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: /Edit Amina Nakato/ })).toBeInTheDocument()
  })

  it('goes back to the list without saving', async () => {
    const { user } = await setup()
    await user.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(within(screen.getByRole('dialog')).getByText('Peter Okello')).toBeInTheDocument()
    expect(db.rpc).not.toHaveBeenCalled()
  })
})
