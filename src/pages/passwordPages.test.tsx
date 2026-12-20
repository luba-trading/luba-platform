import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  updateUser: vi.fn(), signOut: vi.fn(), markActive: vi.fn(),
  auth: { session: null as null | { user: { email: string } }, loading: false, profile: null as null | { email: string } },
  navigate: vi.fn(),
}))
vi.mock('../lib/supabase', () => ({ supabase: { auth: { updateUser: h.updateUser, signOut: h.signOut } } }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => h.auth }))
vi.mock('../auth/idle', () => ({ markActive: h.markActive }))
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => h.navigate }))

const { default: ResetPassword } = await import('./ResetPassword')
const { default: ChangePassword } = await import('./ChangePassword')

const PASSWORD = 'three green maize sacks'
beforeEach(() => {
  h.updateUser.mockReset().mockResolvedValue({ error: null })
  h.signOut.mockReset().mockResolvedValue({ error: null })
  h.markActive.mockReset()
  h.navigate.mockReset()
  h.auth.session = { user: { email: 'staff@luba.example' } }
  h.auth.loading = false
  h.auth.profile = null
})

const fill = (a: string, b: string) => {
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: a } })
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: b } })
}
const save = () => screen.getByRole('button', { name: /^(Save new password|Saving…)$/ })

describe('the new-password form', () => {
  it('cannot be saved until the password is long enough and confirmed', () => {
    render(<MemoryRouter><ChangePassword /></MemoryRouter>)
    expect(save()).toBeDisabled()
    fill('short', 'short')
    expect(screen.getByText(/Use at least 12 characters/)).toBeInTheDocument()
    expect(save()).toBeDisabled()
    fill(PASSWORD, 'something else entirely')
    expect(screen.getByText('The two passwords do not match.')).toBeInTheDocument()
    expect(save()).toBeDisabled()
    fill(PASSWORD, PASSWORD)
    expect(save()).toBeEnabled()
  })

  it('refuses the email address as the password', () => {
    render(<MemoryRouter><ChangePassword /></MemoryRouter>)
    fill('staff@luba.example', 'staff@luba.example')
    expect(screen.getByText('Your password cannot be your email address.')).toBeInTheDocument()
    expect(save()).toBeDisabled()
  })

  it('changes the password, then signs the other devices out', async () => {
    render(<MemoryRouter><ChangePassword /></MemoryRouter>)
    fill(PASSWORD, PASSWORD)
    await userEvent.setup().click(save())
    expect(h.updateUser).toHaveBeenCalledWith({ password: PASSWORD })
    await waitFor(() => expect(h.signOut).toHaveBeenCalledWith({ scope: 'others' }))
    expect(await screen.findByText(/Your password has been changed. Other devices have been signed out./)).toBeInTheDocument()
  })

  it('shows why the service refused it, and does not sign anyone out', async () => {
    h.updateUser.mockResolvedValue({ error: { message: 'Password is known to be weak and easy to guess' } })
    render(<MemoryRouter><ChangePassword /></MemoryRouter>)
    fill(PASSWORD, PASSWORD)
    await userEvent.setup().click(save())
    expect(await screen.findByText(/known to be weak/)).toBeInTheDocument()
    expect(h.signOut).not.toHaveBeenCalled()
  })

  it('tells staff that no admin can see or set their password', () => {
    render(<MemoryRouter><ChangePassword /></MemoryRouter>)
    expect(screen.getByText(/no admin can see or set it/)).toBeInTheDocument()
  })
})

describe('the reset link page', () => {
  it('lets someone who followed a valid link choose a new password', async () => {
    render(<MemoryRouter><ResetPassword /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: 'Choose a new password' })).toBeInTheDocument()
    fill(PASSWORD, PASSWORD)
    await userEvent.setup().click(save())
    expect(await screen.findByText(/Your password has been changed/)).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Continue' }))
    expect(h.navigate).toHaveBeenCalledWith('/', { replace: true })
  })

  it('stamps activity on arrival so the new session is not signed out as idle', () => {
    render(<MemoryRouter><ResetPassword /></MemoryRouter>)
    expect(h.markActive).toHaveBeenCalled()
  })

  it('says the link has expired, with no form, when there is no recovery session', () => {
    h.auth.session = null
    render(<MemoryRouter><ResetPassword /></MemoryRouter>)
    expect(screen.getByText(/expired or has already been used/)).toBeInTheDocument()
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to sign in' })).toHaveAttribute('href', '/sign-in')
  })

  it('shows a spinner, never the expired message, while the session is still loading', () => {
    h.auth.session = null
    h.auth.loading = true
    render(<MemoryRouter><ResetPassword /></MemoryRouter>)
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByText(/expired/)).not.toBeInTheDocument()
  })
})
