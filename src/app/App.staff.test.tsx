import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppRole } from '../lib/types'

const auth = vi.hoisted(() => ({ roles: [] as string[] }))

vi.mock('../lib/supabase', () => ({ supabase: { auth: {}, from: () => ({}), rpc: vi.fn() } }))
vi.mock('../auth/AuthProvider', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    session: { user: { id: 'u1' } }, loading: false, profileReady: true, signOut: vi.fn(),
    profile: { id: 'u1', email: 'a@b.co', phone: null, kyc_status: 'approved', account_status: 'active', restrictions: [] },
    hasRole: (r: AppRole) => auth.roles.includes(r), roles: auth.roles, refreshProfile: vi.fn(),
  }),
}))
vi.mock('../auth/idle', () => ({
  useIdleSignOut: vi.fn(), takeIdleSignOutFlag: () => false, peekIdleSignOutFlag: () => false,
  markActive: vi.fn(), clearActivity: vi.fn(), IDLE_MINUTES: 15,
}))
vi.mock('../pages/ChangePassword', () => ({ default: () => <p>CHANGE PASSWORD</p> }))
vi.mock('../pages/Dashboard', () => ({ default: () => <p>DASHBOARD</p> }))
vi.mock('../pages/Market', () => ({ default: () => <p>MARKET</p> }))
vi.mock('../pages/Wallet', () => ({ default: () => <p>WALLET</p> }))
vi.mock('../pages/Portfolio', () => ({ default: () => <p>PORTFOLIO</p> }))
vi.mock('../pages/Buyback', () => ({ default: () => <p>BUYBACK</p> }))
vi.mock('../pages/admin/AdminTabs', () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
vi.mock('../pages/admin/Overview', () => ({ default: () => <p>ADMIN OVERVIEW</p> }))
vi.mock('../pages/hub/Hub', () => ({ default: () => <p>HUB SCREEN</p> }))
vi.mock('../pages/auditor/AuditorPortal', () => ({ default: () => <p>AUDITOR PORTAL</p> }))

const { default: App } = await import('./App')

function visit(path: string) {
  window.history.pushState({}, '', path)
  return render(<App />)
}
const tab = (name: string) => screen.queryByRole('link', { name })

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  auth.roles = []
})

describe('staff do not trade, and the screens follow', () => {
  it('an investor gets the investor home and tabs', () => {
    auth.roles = ['investor']
    visit('/')
    expect(screen.getByText('DASHBOARD')).toBeInTheDocument()
    expect(tab('Home')).toBeInTheDocument()
    expect(tab('Market')).toBeInTheDocument()
    expect(tab('Wallet')).toBeInTheDocument()
  })

  it('an admin lands on the admin screens instead of the investor dashboard', async () => {
    auth.roles = ['platform_admin']
    visit('/')
    expect(await screen.findByText('ADMIN OVERVIEW')).toBeInTheDocument()
    expect(screen.queryByText('DASHBOARD')).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/admin/overview')
  })

  it('an admin sees admin and hub tabs, and no Home, Market or Wallet', () => {
    auth.roles = ['platform_admin']
    visit('/')
    expect(tab('Admin')).toBeInTheDocument()
    expect(tab('Hub')).toBeInTheDocument()
    expect(tab('Home')).not.toBeInTheDocument()
    expect(tab('Market')).not.toBeInTheDocument()
    expect(tab('Wallet')).not.toBeInTheDocument()
  })

  it('an admin who opens the market by its address is sent back to their own work', () => {
    auth.roles = ['platform_admin']
    visit('/market')
    expect(screen.queryByText('MARKET')).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/admin/overview')
  })

  it('the buy-back screen is closed to staff too', () => {
    auth.roles = ['hub_manager']
    visit('/buyback')
    expect(screen.queryByText('BUYBACK')).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/hub')
  })

  it('a hub manager lands on the hub and sees only the Hub tab', () => {
    auth.roles = ['hub_manager']
    visit('/')
    expect(screen.getByText('HUB SCREEN')).toBeInTheDocument()
    expect(tab('Hub')).toBeInTheDocument()
    expect(tab('Market')).not.toBeInTheDocument()
    expect(tab('Admin')).not.toBeInTheDocument()
  })

  it('an auditor lands on the auditor portal and sees only the Audit tab', async () => {
    auth.roles = ['auditor']
    visit('/')
    expect(await screen.findByText('AUDITOR PORTAL')).toBeInTheDocument()
    expect(tab('Audit')).toBeInTheDocument()
    expect(tab('Market')).not.toBeInTheDocument()
    expect(tab('Wallet')).not.toBeInTheDocument()
  })

  it('a staff member who still has money can reach the wallet to withdraw it, without a tab for it', () => {
    auth.roles = ['hub_manager']
    visit('/wallet')
    expect(screen.getByText('WALLET')).toBeInTheDocument()
    expect(tab('Wallet')).not.toBeInTheDocument()
  })

  it('a staff member can still reach the portfolio to collect produce they already hold', () => {
    auth.roles = ['auditor']
    visit('/portfolio')
    expect(screen.getByText('PORTFOLIO')).toBeInTheDocument()
  })

  it('a farmer keeps the farmer tabs', () => {
    auth.roles = ['investor', 'farmer']
    visit('/')
    expect(tab('My produce')).toBeInTheDocument()
    expect(tab('Market')).toBeInTheDocument()
    expect(tab('Home')).not.toBeInTheDocument()
  })
})

describe('staff and their password', () => {
  it('a staff member has a Password link, and it opens the change-password page', () => {
    auth.roles = ['hub_manager']
    visit('/hub')
    expect(screen.getByRole('link', { name: 'Password' })).toHaveAttribute('href', '/account/password')
  })

  it('an investor has none, because an investor signs in with an emailed code', () => {
    auth.roles = ['investor']
    visit('/')
    expect(screen.queryByRole('link', { name: 'Password' })).not.toBeInTheDocument()
  })

  it('the change-password page is open to a signed-in staff member', () => {
    auth.roles = ['platform_admin']
    visit('/account/password')
    expect(screen.getByText('CHANGE PASSWORD')).toBeInTheDocument()
  })
})
