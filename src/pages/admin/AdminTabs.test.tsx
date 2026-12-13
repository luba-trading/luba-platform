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

/** The hrefs AdminTabs offers, in order. */
const tabHrefs = () =>
  screen.getAllByRole('tab').map((t) => t.getAttribute('href') ?? '')

beforeEach(() => vi.clearAllMocks())

describe('AdminTabs', () => {
  it('offers a tab for every admin route, so no screen is reachable only by typing its URL', () => {
    renderAt('/admin/deposits')
    const hrefs = tabHrefs()

    // Kept as a list rather than derived from the module: deriving it from the
    // same array the component maps over would pass even if the entry vanished.
    for (const expected of [
      '/admin/overview',
      '/admin/deposits',
      '/admin/withdrawals',
      '/admin/buyback',
      '/admin/collections',
      '/admin/farmers',
      '/admin/kyc',
      '/admin/roles',
      '/admin/prices',
      '/admin/quarantine',
      '/admin/users',
      '/admin/reports',
      '/admin/website',
    ]) {
      expect(hrefs, `${expected} is missing from the admin tab bar`).toContain(expected)
    }
  })

  it('marks the tab you are on as selected', () => {
    renderAt('/admin/buyback')
    const selected = screen.getAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true')
    expect(selected).toHaveLength(1)
    expect(selected[0]).toHaveAttribute('href', '/admin/buyback')
  })

  it('asks for the buy-back queue, so the badge has a number to show', () => {
    renderAt('/admin/buyback')
    // The count comes from list_buyback_queue; without the call the badge is blind.
    expect(vi.mocked(supabase.rpc)).toHaveBeenCalled()
  })
})
