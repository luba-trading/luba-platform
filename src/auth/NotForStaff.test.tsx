import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppRole } from '../lib/types'

const auth = { profileReady: true, roles: [] as AppRole[] }
vi.mock('./AuthProvider', () => ({
  useAuth: () => ({ profileReady: auth.profileReady, hasRole: (r: AppRole) => auth.roles.includes(r) }),
}))

const { NotForStaff } = await import('./NotForStaff')

function renderAt(path = '/market') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/market" element={<NotForStaff><p>Market screen</p></NotForStaff>} />
        <Route path="/admin/overview" element={<p>Admin screen</p>} />
        <Route path="/hub" element={<p>Hub screen</p>} />
        <Route path="/auditor" element={<p>Auditor screen</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  auth.profileReady = true
  auth.roles = []
})

describe('NotForStaff', () => {
  it('waits for the profile, so staff never see a flash of the investor screen', () => {
    auth.profileReady = false
    auth.roles = ['platform_admin']
    renderAt()
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByText('Market screen')).not.toBeInTheDocument()
    expect(screen.queryByText('Admin screen')).not.toBeInTheDocument()
  })

  it.each([
    ['an investor', ['investor']],
    ['a farmer', ['investor', 'farmer']],
    ['a marketing agent', ['investor', 'marketing_agent']],
    ['a bulk buyer', ['bulk_buyer']],
  ] as [string, AppRole[]][])('shows the screen to %s', (_who, roles) => {
    auth.roles = roles
    renderAt()
    expect(screen.getByText('Market screen')).toBeInTheDocument()
  })

  it('sends an admin to the admin screens', () => {
    auth.roles = ['platform_admin']
    renderAt()
    expect(screen.getByText('Admin screen')).toBeInTheDocument()
    expect(screen.queryByText('Market screen')).not.toBeInTheDocument()
  })

  it('sends a hub manager to the hub', () => {
    auth.roles = ['hub_manager']
    renderAt()
    expect(screen.getByText('Hub screen')).toBeInTheDocument()
  })

  it('sends an auditor to the auditor portal', () => {
    auth.roles = ['auditor']
    renderAt()
    expect(screen.getByText('Auditor screen')).toBeInTheDocument()
  })

  it('sends someone with several staff roles to the most senior screen', () => {
    auth.roles = ['hub_manager', 'auditor', 'platform_admin']
    renderAt()
    expect(screen.getByText('Admin screen')).toBeInTheDocument()
  })

  it('staff who also hold a leftover investor role are still sent away', () => {
    auth.roles = ['investor', 'hub_manager']
    renderAt()
    expect(screen.getByText('Hub screen')).toBeInTheDocument()
    expect(screen.queryByText('Market screen')).not.toBeInTheDocument()
  })
})
