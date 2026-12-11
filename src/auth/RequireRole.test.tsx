import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppRole } from '../lib/types'

const auth = { profileReady: true, roles: [] as AppRole[] }
vi.mock('./AuthProvider', () => ({
  useAuth: () => ({ profileReady: auth.profileReady, hasRole: (r: AppRole) => auth.roles.includes(r) }),
}))

const { RequireRole } = await import('./RequireRole')

function renderAt(role: AppRole | AppRole[]) {
  return render(
    <MemoryRouter initialEntries={['/admin']}>
      <Routes>
        <Route path="/" element={<p>Home screen</p>} />
        <Route path="/admin" element={<RequireRole role={role}><p>Admin screen</p></RequireRole>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  auth.profileReady = true
  auth.roles = []
})

describe('RequireRole', () => {
  it('waits for the profile instead of deciding early', () => {
    auth.profileReady = false
    auth.roles = ['platform_admin']
    renderAt('platform_admin')

    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByText('Admin screen')).not.toBeInTheDocument()
    expect(screen.queryByText('Home screen')).not.toBeInTheDocument()
  })

  it('shows the screen to a user holding the role', () => {
    auth.roles = ['investor', 'platform_admin']
    renderAt('platform_admin')
    expect(screen.getByText('Admin screen')).toBeInTheDocument()
  })

  it('sends a user without the role home', () => {
    auth.roles = ['investor']
    renderAt('platform_admin')
    expect(screen.queryByText('Admin screen')).not.toBeInTheDocument()
    expect(screen.getByText('Home screen')).toBeInTheDocument()
  })

  it('accepts any one of several roles', () => {
    auth.roles = ['auditor']
    renderAt(['platform_admin', 'auditor'])
    expect(screen.getByText('Admin screen')).toBeInTheDocument()
  })

  it('does not treat a held role as a pass for a different one', () => {
    auth.roles = ['hub_manager']
    renderAt(['platform_admin', 'auditor'])
    expect(screen.getByText('Home screen')).toBeInTheDocument()
  })
})
