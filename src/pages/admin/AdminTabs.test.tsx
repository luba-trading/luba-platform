import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

/**
 * Every admin screen behind AdminTabs has to be reachable from AdminTabs.
 *
 * This exists because it was not. A change to the tab bar to add scroll arrows
 * dropped the Buy-backs entry while leaving its route in place, so
 * `/admin/buyback` worked if you typed it and was invisible if you did not.
 * tsc cannot see that: the route and the page were both fine, and nothing
 * connects the two. A test that walks the routes can.
 */

vi.mock('../../lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: [], error: null })),
    from: () => ({
      select: () => ({
        eq: () => ({ in: async () => ({ count: 0, error: null }) }),
        in: async () => ({ count: 0, error: null }),
      }),
    }),
  },
}))

const { default: AdminTabs } = await import('./AdminTabs')
const { supabase } = await import('../../lib/supabase')

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/admin/*" element={<AdminTabs><div /></AdminTabs>} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Every admin route, kept as a list rather than derived from the component's own groups:
 * deriving it from the same array the component maps over would pass even if an entry vanished. */
const ROUTES = [
  '/admin/overview', '/admin/deposits', '/admin/withdrawals', '/admin/buyback', '/admin/collections',
  '/admin/farmers', '/admin/transfers', '/admin/referrals', '/admin/commercial-sales', '/admin/bulk-offers', '/admin/kyc',
  '/admin/roles', '/admin/prices', '/admin/quarantine', '/admin/users', '/admin/reports', '/admin/website',
  '/admin/notification-problems', '/admin/agreement-terms', '/admin/hubs', '/admin/commodities', '/admin/stock-losses',
  '/admin/enquiries', '/admin/settings', '/admin/audit-trail',
]

const hrefs = () => Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href') ?? '')

beforeEach(() => vi.clearAllMocks())

describe('AdminTabs', () => {
  it.each(ROUTES)('reaches %s from the navigation, so no screen is reachable only by typing its URL', (route) => {
    renderAt(route)
    expect(hrefs(), `${route} is missing from the admin navigation`).toContain(route)
  })

  it('marks the screen you are on as selected, and only that one', () => {
    renderAt('/admin/buyback')
    const selected = screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true')
    expect(selected).toHaveLength(1)
    expect(selected[0]).toHaveAttribute('href', '/admin/buyback')
  })

  it('shows the group you are in as the current one', () => {
    renderAt('/admin/buyback')
    const current = Array.from(document.querySelectorAll('a[aria-current="page"]'))
    expect(current).toHaveLength(1)
    expect(current[0]).toHaveTextContent('Trading & stock')
  })

  it.each(['/admin/deposits', '/admin/prices', '/admin/kyc', '/admin/reports'])(
    'keeps the tab row for %s to six screens or fewer, so it stays readable on a phone',
    (route) => {
      renderAt(route)
      expect(screen.getAllByRole('tab').length).toBeLessThanOrEqual(6)
    },
  )

  it('asks for the buy-back queue, so the badge has a number to show', () => {
    renderAt('/admin/buyback')
    // The count comes from list_buyback_queue; without the call the badge is blind.
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalled()
  })
})
