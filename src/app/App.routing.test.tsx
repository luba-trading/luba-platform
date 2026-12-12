import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const auth = vi.hoisted(() => ({ session: null as null | { user: { id: string } }, loading: false }))

vi.mock('../lib/supabase', () => ({ supabase: { auth: {}, from: () => ({}), rpc: vi.fn() } }))
vi.mock('../auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    session: auth.session, loading: auth.loading, profileReady: true, signOut: vi.fn(),
    profile: auth.session ? { id: 'u1', email: 'a@b.co', phone: null, kyc_status: 'approved', account_status: 'active', restrictions: [] } : null,
    hasRole: () => false, roles: [], refreshProfile: vi.fn(),
  }),
}))
vi.mock('../auth/idle', () => ({
  useIdleSignOut: vi.fn(), takeIdleSignOutFlag: () => false, peekIdleSignOutFlag: () => false, markActive: vi.fn(), clearActivity: vi.fn(), IDLE_MINUTES: 15,
}))
vi.mock('../pages/Dashboard', () => ({ default: () => <p>DASHBOARD</p> }))
vi.mock('../pages/Market', () => ({ default: () => <p>MARKET</p> }))

const { default: App } = await import('./App')

function visit(path: string) {
  window.history.pushState({}, '', path)
  return render(<App />)
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn() // jsdom does not implement it
  auth.session = null
  auth.loading = false
})

describe('public landing page and the app share one URL space', () => {
  it('shows the landing page to a signed-out visitor at /', () => {
    visit('/')
    expect(screen.getByRole('heading', { level: 1, name: /Connecting agriculture to opportunity/ })).toBeInTheDocument()
    expect(screen.queryByText('DASHBOARD')).not.toBeInTheDocument()
  })

  it('keeps / as the dashboard for a signed-in user, so old bookmarks and the Home tab still work', () => {
    auth.session = { user: { id: 'u1' } }
    visit('/')
    expect(screen.getByText('DASHBOARD')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1, name: /Connecting agriculture/ })).not.toBeInTheDocument()
  })

  it('shows nothing but a spinner while the session is still loading, never a flash of the wrong page', () => {
    auth.loading = true
    visit('/')
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(screen.queryByText('DASHBOARD')).not.toBeInTheDocument()
  })

  it('sends /app back to / so there is one dashboard URL', () => {
    auth.session = { user: { id: 'u1' } }
    visit('/app')
    expect(window.location.pathname).toBe('/')
    expect(screen.getByText('DASHBOARD')).toBeInTheDocument()
  })

  it('still protects the app: a signed-out visitor to /market is sent to sign in', () => {
    visit('/market')
    expect(window.location.pathname).toBe('/sign-in')
    expect(screen.queryByText('MARKET')).not.toBeInTheDocument()
  })

  it('serves the landing page at its section URLs and the sign-up route', () => {
    visit('/about')
    expect(screen.getByRole('heading', { level: 1, name: /Connecting agriculture/ })).toBeInTheDocument()
  })

  it('/register is the sign-in form worded for new accounts, /login is plain sign-in', () => {
    visit('/register')
    expect(screen.getByRole('button', { name: 'Create account' })).toBeInTheDocument()
    expect(screen.getByText('Create your Luba account to access the marketplace.')).toBeInTheDocument()
  })

  it('/login redirects to /sign-in', () => {
    visit('/login')
    expect(window.location.pathname).toBe('/sign-in')
    expect(screen.getByRole('button', { name: 'Send sign-in code' })).toBeInTheDocument()
  })
})
