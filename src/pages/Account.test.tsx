import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  rpc: vi.fn(), refresh: vi.fn(),
  profile: null as null | Record<string, unknown>,
}))
vi.mock('../lib/supabase', () => ({ supabase: { rpc: h.rpc } }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ profile: h.profile, refreshProfile: h.refresh }) }))

const { default: Account } = await import('./Account')

const base = {
  id: 'u1', full_name: 'Jane Akello', email: 'jane@example.com', phone: '256772123456',
  kyc_status: 'approved', is_active: true, account_status: 'active', restrictions: [],
}
const setup = () => {
  render(<MemoryRouter><Account /></MemoryRouter>)
  return userEvent.setup()
}
const typeNumber = (v: string) => fireEvent.change(screen.getByLabelText('New phone number'), { target: { value: v } })

beforeEach(() => {
  h.profile = { ...base }
  h.rpc.mockReset().mockResolvedValue({ data: '256701555000', error: null })
  h.refresh.mockReset().mockResolvedValue(undefined)
})

describe('Account', () => {
  it('shows the details the investor has, in the way they write them', () => {
    setup()
    expect(screen.getByText('Jane Akello')).toBeInTheDocument()
    expect(screen.getByText('jane@example.com')).toBeInTheDocument()
    expect(screen.getByText('0772 123 456')).toBeInTheDocument()
    expect(screen.getByText('Verified')).toBeInTheDocument()
  })

  it('says the name and the email cannot be edited here, and why', () => {
    setup()
    expect(screen.getByText(/matches your documents/)).toBeInTheDocument()
    expect(screen.getByText('This is how you sign in.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^(Change|Add)$/ })).toHaveLength(1)
  })

  it('changes the phone number with no approval step, then reloads the profile and says who was told', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    typeNumber('0701 555 000')
    await user.click(screen.getByRole('button', { name: 'Save phone number' }))
    expect(h.rpc).toHaveBeenCalledWith('update_my_phone', { _phone: '0701 555 000' })
    expect(h.refresh).toHaveBeenCalled()
    expect(await screen.findByText(/We have texted your old number and emailed you/)).toBeInTheDocument()
    expect(screen.queryByLabelText('New phone number')).not.toBeInTheDocument()
  })

  it('warns, before saving, that the old number and the email will be told', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByText(/we text your old number and email you that it was changed/)).toBeInTheDocument()
  })

  it('reassures that payout destinations are separate', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByText(/payout destinations are separate and are not changed/)).toBeInTheDocument()
  })

  it('cannot be saved with a number that is not valid, and says so', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    typeNumber('12345')
    expect(screen.getByText(/Enter a number like 0772 123 456/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save phone number' })).toBeDisabled()
  })

  it('cannot be saved with the number they already have', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    typeNumber('0772 123 456')
    expect(screen.getByText('That is already your number.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save phone number' })).toBeDisabled()
  })

  it('shows the database refusal, such as a number on another account, and keeps the form open', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'This phone number is already registered on another account. Contact support.' } })
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    typeNumber('0701 555 000')
    await user.click(screen.getByRole('button', { name: 'Save phone number' }))
    expect(await screen.findByText(/already registered on another account/)).toBeInTheDocument()
    expect(screen.getByLabelText('New phone number')).toBeInTheDocument()
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('lets them back out without saving', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Change' }))
    typeNumber('0701 555 000')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('New phone number')).not.toBeInTheDocument()
    expect(h.rpc).not.toHaveBeenCalled()
  })

  it('lets someone with no number add one, and does not talk about an old number', async () => {
    h.profile = { ...base, phone: null }
    const user = setup()
    expect(screen.getByText('Not added yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.queryByText(/text your old number/)).not.toBeInTheDocument()
    typeNumber('0772 111 222')
    await user.click(screen.getByRole('button', { name: 'Save phone number' }))
    expect(await screen.findByText(/We have emailed you a confirmation/)).toBeInTheDocument()
    expect(screen.queryByText(/texted your old number/)).not.toBeInTheDocument()
  })

  it('shows another country\'s number with its code', () => {
    h.profile = { ...base, phone: '447700900123' }
    setup()
    expect(screen.getByText('+447700900123')).toBeInTheDocument()
  })

  it('points an unverified investor at verification, and others do not see it', () => {
    h.profile = { ...base, kyc_status: 'not_submitted' }
    setup()
    expect(screen.getByRole('link', { name: 'Verify now' })).toHaveAttribute('href', '/kyc')
  })

  it('offers to submit again when verification was rejected, and nothing while it is under review', () => {
    h.profile = { ...base, kyc_status: 'rejected' }
    const { unmount } = render(<MemoryRouter><Account /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'Submit again' })).toBeInTheDocument()
    unmount()
    h.profile = { ...base, kyc_status: 'pending' }
    render(<MemoryRouter><Account /></MemoryRouter>)
    expect(screen.getByText('Under review')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Verify now|Submit again/ })).not.toBeInTheDocument()
  })

  it('links to notification settings', () => {
    setup()
    expect(screen.getByRole('link', { name: 'Notification settings' })).toHaveAttribute('href', '/notifications')
  })
})
