import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContactEnquiry } from '../../lib/types'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: db.rpc } }))
const { default: Enquiries } = await import('./Enquiries')

const base: ContactEnquiry = {
  id: 'e1', created_at: '2026-12-17T08:00:00Z', name: 'Amina Nakato', email: 'amina@example.com', phone: '0772 123456',
  topic: 'bulk_buyer', message: 'I want to buy 5 tonnes of maize every month.', status: 'new', from_member: false,
  handled_by_name: null, handled_at: null, replies: [],
}
const rows = (...r: ContactEnquiry[]) => ({ data: r, error: null })
const calls = (name: string) => db.rpc.mock.calls.filter(([n]) => n === name)

beforeEach(() => {
  db.rpc.mockReset()
  db.rpc.mockImplementation(async (name: string) => (name === 'list_contact_enquiries' ? rows(base) : { data: null, error: null }))
})

describe('admin Enquiries', () => {
  it('lists open enquiries with how to reach each person', async () => {
    render(<Enquiries />)
    const card = await screen.findByRole('article', { name: 'Enquiry from Amina Nakato' })
    expect(within(card).getByText('I want to buy 5 tonnes of maize every month.')).toBeInTheDocument()
    expect(within(card).getByText('Bulk buyer')).toBeInTheDocument()
    expect(within(card).getByText('New')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'amina@example.com' })).toHaveAttribute('href', 'mailto:amina@example.com')
    expect(within(card).getByRole('link', { name: '0772 123456' })).toHaveAttribute('href', 'tel:0772123456')
    expect(calls('list_contact_enquiries')[0][1]).toEqual({ _status: null })
  })

  it('builds a WhatsApp link with the country code for a local number, and keeps an international one', async () => {
    db.rpc.mockImplementation(async (name: string) => (name === 'list_contact_enquiries'
      ? rows(base, { ...base, id: 'e2', name: 'Kofi', phone: '+233 24 123 4567', email: null }) : { data: null, error: null }))
    render(<Enquiries />)
    const links = (await screen.findAllByRole('link', { name: 'WhatsApp' })).map((a) => a.getAttribute('href'))
    expect(links).toEqual(['https://wa.me/256772123456', 'https://wa.me/233241234567'])
  })

  it('says when there is nothing to do', async () => {
    db.rpc.mockResolvedValue(rows())
    render(<Enquiries />)
    expect(await screen.findByText('No open enquiries.')).toBeInTheDocument()
  })

  it('shows the error, not an empty "all clear", when it cannot load', async () => {
    db.rpc.mockResolvedValue({ data: null, error: { message: 'Only platform admins can read enquiries' } })
    render(<Enquiries />)
    expect(await screen.findByText(/Only platform admins can read enquiries/)).toBeInTheDocument()
  })

  it('sends an email reply and reloads', async () => {
    const user = userEvent.setup()
    render(<Enquiries />)
    await user.click(await screen.findByRole('button', { name: 'Answer' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('I want to buy 5 tonnes of maize every month.')).toBeInTheDocument()
    expect(within(dialog).getByText(/Emailed to amina@example.com/)).toBeInTheDocument()
    const send = within(dialog).getByRole('button', { name: 'Send reply' })
    expect(send).toBeDisabled()
    await user.type(within(dialog).getByLabelText('Your reply'), 'We can supply that. A manager will call you.')
    await user.click(send)
    expect(calls('reply_to_contact_enquiry')).toEqual([[
      'reply_to_contact_enquiry', { _enquiry_id: 'e1', _body: 'We can supply that. A manager will call you.', _via: 'email' },
    ]])
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(calls('list_contact_enquiries')).toHaveLength(2)
  })

  it('records a phone answer when there is no email, and says nothing is sent', async () => {
    db.rpc.mockImplementation(async (name: string) => (name === 'list_contact_enquiries'
      ? rows({ ...base, email: null }) : { data: null, error: null }))
    const user = userEvent.setup()
    render(<Enquiries />)
    await user.click(await screen.findByRole('button', { name: 'Answer' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Nothing is sent from here/)).toBeInTheDocument()
    await user.type(within(dialog).getByLabelText('What you told them'), 'Called; hub visit on Friday.')
    await user.click(within(dialog).getByRole('button', { name: 'Record answer' }))
    expect(calls('reply_to_contact_enquiry')[0][1]).toMatchObject({ _via: 'phone', _body: 'Called; hub visit on Friday.' })
  })

  it('keeps the dialog open and shows the reason if the reply is refused', async () => {
    db.rpc.mockImplementation(async (name: string) => (name === 'reply_to_contact_enquiry'
      ? { data: null, error: { message: 'This enquiry is closed. Reopen it to answer.' } } : rows(base)))
    const user = userEvent.setup()
    render(<Enquiries />)
    await user.click(await screen.findByRole('button', { name: 'Answer' }))
    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Your reply'), 'Hello')
    await user.click(within(dialog).getByRole('button', { name: 'Send reply' }))
    expect(await within(dialog).findByText(/is closed/)).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('shows earlier answers under the message, with who gave them and how', async () => {
    db.rpc.mockResolvedValue(rows({ ...base, status: 'answered', replies: [
      { id: 'r1', created_at: '2026-12-17T09:00:00Z', via: 'email', body: 'We can supply 5 tonnes monthly.', by: 'Grace Auma' },
      { id: 'r2', created_at: '2026-12-17T10:00:00Z', via: 'phone', body: 'Called to confirm the delivery hub.', by: 'Peter Okello' },
    ] }))
    render(<Enquiries />)
    const card = await screen.findByRole('article', { name: 'Enquiry from Amina Nakato' })
    expect(within(card).getByText('Answered')).toBeInTheDocument()
    expect(within(card).getByText(/Emailed by Grace Auma/)).toBeInTheDocument()
    expect(within(card).getByText('We can supply 5 tonnes monthly.')).toBeInTheDocument()
    expect(within(card).getByText(/Phoned by Peter Okello/)).toBeInTheDocument()
  })

  it('closes an enquiry, and reopens it from the Closed list', async () => {
    const user = userEvent.setup()
    render(<Enquiries />)
    const close = await screen.findByRole('button', { name: 'Close' })
    // What the list returns once the close has happened; the screen reloads after it.
    db.rpc.mockImplementation(async (name: string) => (name === 'list_contact_enquiries' ? rows({ ...base, status: 'closed' }) : { data: null, error: null }))
    await user.click(close)
    expect(calls('set_contact_enquiry_status')).toEqual([['set_contact_enquiry_status', { _enquiry_id: 'e1', _status: 'closed' }]])

    expect(await screen.findByText('No open enquiries.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Closed \(1\)/ }))
    await user.click(await screen.findByRole('button', { name: 'Reopen' }))
    expect(calls('set_contact_enquiry_status')[1][1]).toEqual({ _enquiry_id: 'e1', _status: 'open' })
  })

  it('offers no Answer button on a closed enquiry', async () => {
    db.rpc.mockResolvedValue(rows({ ...base, status: 'closed' }))
    const user = userEvent.setup()
    render(<Enquiries />)
    await user.click(await screen.findByRole('button', { name: /Closed \(1\)/ }))
    expect(await screen.findByText('Closed', { selector: '.MuiChip-label' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument()
  })

  it('marks a signed-in member', async () => {
    db.rpc.mockResolvedValue(rows({ ...base, from_member: true }))
    render(<Enquiries />)
    expect(await screen.findByText('Signed-in member')).toBeInTheDocument()
  })
})
