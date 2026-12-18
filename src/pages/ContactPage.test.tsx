import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ submit: vi.fn(), content: {} as Record<string, string> }))
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (fn: string, args?: Record<string, unknown>) => fn === 'public_site_content'
      ? Promise.resolve({ data: { content: db.content, commodities: [] } })
      : db.submit(fn, args),
  },
}))

const { default: ContactPage } = await import('./ContactPage')

const show = (path = '/contact') => render(<MemoryRouter initialEntries={[path]}><ContactPage /></MemoryRouter>)

async function fill(user: ReturnType<typeof userEvent.setup>, v: { name?: string; email?: string; phone?: string; message?: string; topic?: string }) {
  if (v.topic) {
    await user.click(screen.getByRole('combobox', { name: /what is your enquiry about/i }))
    await user.click(await screen.findByRole('option', { name: v.topic }))
  }
  if (v.name) await user.type(screen.getByLabelText(/your name/i), v.name)
  if (v.email) await user.type(screen.getByLabelText(/^email/i), v.email)
  if (v.phone) await user.type(screen.getByLabelText(/phone or whatsapp/i), v.phone)
  if (v.message) await user.type(screen.getByLabelText(/your message/i), v.message)
}

beforeEach(() => { db.submit.mockReset(); db.submit.mockResolvedValue({ data: null, error: null }); db.content = {} })

describe('ContactPage', () => {
  it('is a real page with a heading and the shared navigation, not a scroll position on the landing page', async () => {
    show()
    expect(screen.getByRole('heading', { level: 1, name: 'Talk to Luba' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Contact' }).length).toBeGreaterThan(0)
  })

  it('shows the contact details an admin has saved, and nothing where there are none', async () => {
    db.content = { contact_phone: '0700 123 456', contact_email: 'hello@luba.example', contact_whatsapp: '+256 700 123 456', contact_address: 'Plot 4, Kampala' }
    show()
    expect(await screen.findByRole('link', { name: '0700 123 456' })).toHaveAttribute('href', 'tel:0700123456')
    expect(screen.getByRole('link', { name: 'hello@luba.example' })).toHaveAttribute('href', 'mailto:hello@luba.example')
    expect(screen.getByRole('link', { name: '+256 700 123 456' })).toHaveAttribute('href', 'https://wa.me/256700123456')
    expect(screen.getByText('Plot 4, Kampala')).toBeInTheDocument()
  })

  it('has no "Reach us directly" block when no details have been saved, but the form is still there', async () => {
    show()
    await waitFor(() => expect(screen.queryByText('Reach us directly')).not.toBeInTheDocument())
    expect(screen.getByLabelText(/your message/i)).toBeInTheDocument()
  })

  it('preselects the topic from the link on the bulk buyer card', () => {
    show('/contact?topic=bulk_buyer')
    expect(screen.getByRole('combobox', { name: /what is your enquiry about/i })).toHaveTextContent('I am a bulk buyer')
  })

  it('ignores a topic it does not know', () => {
    show('/contact?topic=bogus')
    expect(screen.getByRole('combobox', { name: /what is your enquiry about/i })).not.toHaveTextContent('bogus')
  })

  it('sends the enquiry, trimmed, and thanks the person by name', async () => {
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'I am a farmer or supplier', name: '  Amina  ', email: 'amina@example.com', message: 'How do I register my farm with a hub?' })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText(/Thank you, Amina/)).toBeInTheDocument()
    expect(db.submit).toHaveBeenCalledWith('submit_contact_enquiry', {
      _name: 'Amina', _email: 'amina@example.com', _phone: null, _topic: 'farmer_supplier',
      _message: 'How do I register my farm with a hub?', _website: null,
    })
  })

  it('needs a way to reply, a topic and a real message before anything is sent', async () => {
    const user = userEvent.setup()
    show()
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('Please enter your name')).toBeInTheDocument()
    expect(screen.getByText('Please choose what your enquiry is about')).toBeInTheDocument()
    expect(screen.getAllByText('Give an email address or a phone number so we can reply').length).toBe(2)
    expect(screen.getByText(/at least 10 characters/)).toBeInTheDocument()
    expect(db.submit).not.toHaveBeenCalled()
  })

  it('refuses a malformed email or phone number', async () => {
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'Something else', name: 'Sam', email: 'not-an-email', phone: 'abc', message: 'A long enough message' })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText('That email address does not look right')).toBeInTheDocument()
    expect(screen.getByText('That phone number does not look right')).toBeInTheDocument()
    expect(db.submit).not.toHaveBeenCalled()
  })

  it('accepts a phone number alone', async () => {
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'I am an investor', name: 'Sam', phone: '0772 123456', message: 'Please call me about investing.' })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText(/Thank you, Sam/)).toBeInTheDocument()
    expect(db.submit.mock.calls[0][1]).toMatchObject({ _email: null, _phone: '0772 123456' })
  })

  it('shows the database\'s reason when it refuses, and keeps what was typed', async () => {
    db.submit.mockResolvedValue({ data: null, error: { message: 'We are receiving a lot of messages right now. Please try again later, or call or WhatsApp us.' } })
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'Something else', name: 'Sam', email: 'sam@example.com', message: 'A long enough message' })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText(/receiving a lot of messages/)).toBeInTheDocument()
    expect(screen.getByLabelText(/your message/i)).toHaveValue('A long enough message')
    expect(screen.queryByText(/Thank you/)).not.toBeInTheDocument()
  })

  it('says so, rather than failing silently, when the request cannot be made at all', async () => {
    db.submit.mockRejectedValue(new Error('network'))
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'Something else', name: 'Sam', email: 'sam@example.com', message: 'A long enough message' })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    expect(await screen.findByText(/could not send your message/i)).toBeInTheDocument()
  })

  it('passes the hidden trap field along if something fills it, which a person cannot', async () => {
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'Something else', name: 'Bot', email: 'bot@example.com', message: 'A long enough message' })
    await user.type(screen.getByTestId('contact-website'), 'http://spam.example')
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    await screen.findByText(/Thank you/)
    expect(db.submit.mock.calls[0][1]).toMatchObject({ _website: 'http://spam.example' })
  })

  it('hides the trap field from people and screen readers', () => {
    show()
    const field = screen.getByTestId('contact-website')
    expect(field).toHaveAttribute('tabindex', '-1')
    expect(field.closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('lets the person send another message afterwards', async () => {
    const user = userEvent.setup()
    show()
    await fill(user, { topic: 'Something else', name: 'Sam', email: 'sam@example.com', message: 'A long enough message' })
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    await user.click(await screen.findByRole('button', { name: 'Send another message' }))
    expect(screen.getByLabelText(/your message/i)).toHaveValue('')
    expect(screen.getByLabelText(/your name/i)).toHaveValue('Sam')
  })
})
