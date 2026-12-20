import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// A fake of the parts of supabase-js the sign-in flow touches. It behaves like the
// real client: it announces INITIAL_SESSION when someone subscribes, and a verified
// code emits SIGNED_IN before verifyOtp returns.
type Session = { user: { id: string }; access_token: string } | null
type Listener = (event: string, session: Session) => void
const fake = vi.hoisted(() => ({
  session: null as Session,
  listeners: new Set<Listener>(),
  reset: vi.fn(),
  emit(event: string, session: Session) {
    fake.session = session
    fake.listeners.forEach((l) => l(event, session))
  },
}))

vi.mock('../lib/supabase', () => {
  const chain: unknown = new Proxy(function () { /* callable */ }, {
    get: (_t, p) => (p === 'then' ? (res: (v: unknown) => void) => res({ data: null, error: null }) : () => chain),
    apply: () => chain,
  })
  return {
    supabase: {
      from: () => chain,
      rpc: async () => ({ data: [], error: null }),
      auth: {
        getSession: async () => ({ data: { session: fake.session } }),
        onAuthStateChange: (cb: Listener) => {
          fake.listeners.add(cb)
          queueMicrotask(() => cb('INITIAL_SESSION', fake.session))
          return { data: { subscription: { unsubscribe: () => fake.listeners.delete(cb) } } }
        },
        signInWithOtp: async () => ({ error: null }),
        resetPasswordForEmail: (...args: unknown[]) => fake.reset(...args),
        verifyOtp: async () => {
          fake.emit('SIGNED_IN', { user: { id: 'u1' }, access_token: 'x' })
          return { data: { session: fake.session }, error: null }
        },
        signOut: async () => { fake.emit('SIGNED_OUT', null); return { error: null } },
      },
    },
  }
})

vi.mock('../pages/LandingPage', () => ({ default: () => <p>LANDING PAGE</p> }))
vi.mock('../pages/Dashboard', () => ({ default: () => <p>DASHBOARD SCREEN</p> }))

const { default: App } = await import('./App')

async function signInThroughTheForm() {
  fireEvent.change(await screen.findByLabelText('Email address'), { target: { value: 'me@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send sign-in code' }))
  fireEvent.change(await screen.findByLabelText('Sign-in code'), { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
}

beforeEach(() => {
  fake.session = null
  fake.listeners.clear()
  localStorage.clear()
  sessionStorage.clear()
})

describe('signing in with the landing page present', () => {
  it('signed out, the root shows the landing page', async () => {
    window.history.pushState({}, '', '/')
    render(<App />)
    expect(await screen.findByText('LANDING PAGE')).toBeInTheDocument()
  })

  it('signed out, a protected page sends you to the sign-in form, not the landing page', async () => {
    window.history.pushState({}, '', '/market')
    render(<App />)
    expect(await screen.findByLabelText('Email address')).toBeInTheDocument()
    expect(screen.queryByText('LANDING PAGE')).not.toBeInTheDocument()
  })

  it('a correct code takes you to the dashboard, not back to the landing page', async () => {
    window.history.pushState({}, '', '/sign-in')
    render(<App />)
    await signInThroughTheForm()
    expect(await screen.findByText('DASHBOARD SCREEN')).toBeInTheDocument()
    expect(screen.queryByText('LANDING PAGE')).not.toBeInTheDocument()
  })

  it('a correct code takes you to the page you were trying to open', async () => {
    window.history.pushState({}, '', '/wallet')
    render(<App />)
    await signInThroughTheForm()
    await waitFor(() => expect(window.location.pathname).toBe('/wallet'))
    expect(screen.queryByText('LANDING PAGE')).not.toBeInTheDocument()
  })

  it('an inactivity sign-out lands on the sign-in screen and says why, not on the landing page', async () => {
    fake.session = { user: { id: 'u1' }, access_token: 'x' }
    localStorage.setItem('luba.lastActiveAt', String(Date.now() - 3 * 60 * 60_000))
    window.history.pushState({}, '', '/')
    render(<App />)
    expect(await screen.findByLabelText('Email address')).toBeInTheDocument()
    expect(screen.getByText(/signed out after 15 minutes/i)).toBeInTheDocument()
    expect(screen.queryByText('LANDING PAGE')).not.toBeInTheDocument()
  })

  it('a stale last-activity time from an earlier session does not sign the new session out', async () => {
    localStorage.setItem('luba.lastActiveAt', String(Date.now() - 3 * 60 * 60_000))
    window.history.pushState({}, '', '/sign-in')
    render(<App />)
    await signInThroughTheForm()
    expect(await screen.findByText('DASHBOARD SCREEN')).toBeInTheDocument()
    // give any delayed sign-out a chance to fire
    await new Promise((r) => setTimeout(r, 100))
    expect(screen.queryByText('LANDING PAGE')).not.toBeInTheDocument()
    expect(screen.getByText('DASHBOARD SCREEN')).toBeInTheDocument()
  })
})

describe('forgot password', () => {
  beforeEach(() => {
    fake.reset.mockReset().mockResolvedValue({ error: null })
    fake.session = null
    window.history.pushState({}, '', '/sign-in')
  })

  async function openPasswordSignIn(email: string) {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Staff sign-in with password' }))
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: email } })
  }

  it('sends a reset link that comes back to the reset page, and says the same thing for any address', async () => {
    await openPasswordSignIn('Staff@Luba.example ')
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    await screen.findByText(/If that address has an account, we have sent a link/)
    expect(fake.reset).toHaveBeenCalledWith('staff@luba.example', { redirectTo: `${window.location.origin}/reset-password` })
  })

  it('does not reveal whether the address has an account when the service reports an error', async () => {
    fake.reset.mockResolvedValue({ error: { message: 'User not found' } })
    await openPasswordSignIn('nobody@luba.example')
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    await screen.findByText(/If that address has an account, we have sent a link/)
    expect(screen.queryByText('User not found')).not.toBeInTheDocument()
  })

  it('does tell the person when they are asking too often', async () => {
    fake.reset.mockResolvedValue({ error: { message: 'For security purposes, you can only request this after 52 seconds' } })
    await openPasswordSignIn('staff@luba.example')
    fireEvent.click(screen.getByRole('button', { name: 'Forgot password?' }))
    await screen.findByText(/only request this after 52 seconds/)
  })

  it('needs an email address first', async () => {
    await openPasswordSignIn('')
    expect(screen.getByRole('button', { name: 'Forgot password?' })).toBeDisabled()
  })
})
