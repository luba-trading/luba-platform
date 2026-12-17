import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import LandingPage from './LandingPage'

vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: (fn: string) => Promise.resolve(fn === 'public_site_content'
      ? { data: { content: { announcement: 'Hubs closed Friday', contact_phone: '0700 000000' }, commodities: [{ name: 'Maize', image_path: null }, { name: 'Coffee', image_path: null }] } }
      : {
      data: [{ code: 'MZE', name: 'Maize', buy_price_per_kg_ugx: 2050, sell_price_per_kg_ugx: 1950, previous_buy_price_per_kg_ugx: 2000, published_at: '2026-12-12T06:00:00Z' }],
    }),
  },
}))

function setup(path = '/') {
  return render(<MemoryRouter initialEntries={[path]}><LandingPage /></MemoryRouter>)
}

describe('LandingPage', () => {
  it('sends the call-to-action buttons to sign-up and sign-in', () => {
    setup()
    const hrefOf = (name: RegExp) => screen.getAllByRole('link', { name }).map((a) => a.getAttribute('href'))
    expect(hrefOf(/^Start trading$/)).toContain('/register')
    expect(hrefOf(/^Create an account$/)).toEqual(['/register'])
    expect(hrefOf(/^Login$/)).toContain('/sign-in')
  })

  it('has a target on the page for every in-page link, so nothing scrolls nowhere', () => {
    const { container } = setup()
    const anchors = [...container.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')!.slice(1))
    expect(anchors.length).toBeGreaterThan(0)
    for (const id of anchors) expect(container.querySelector(`#${id}`), `#${id}`).not.toBeNull()
  })

  it('has one section for each of the page URLs the router serves', () => {
    const { container } = setup()
    for (const id of ['about', 'how-it-works', 'commodities', 'contact']) {
      expect(container.querySelector(`#${id}`), `#${id}`).not.toBeNull()
    }
  })

  it('shows published prices and no figures for unpriced commodities', async () => {
    setup()
    expect(await screen.findByRole('row', { name: /Maize 2,050 1,950 Up 50/ })).toBeTruthy()
    expect(screen.getByRole('row', { name: /^Coffee – – –$/ })).toBeTruthy()
  })

  it('shows what an admin has saved, and standard wording for the rest', async () => {
    setup()
    expect((await screen.findByRole('status')).textContent).toBe('Hubs closed Friday')
    expect(screen.getByRole('link', { name: '0700 000000' }).getAttribute('href')).toBe('tel:0700000000')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Connecting agriculture to opportunity.')
  })

  it('has exactly one h1', () => {
    setup()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('does not promise returns, prices or yields', () => {
    const { container } = setup()
    expect(container.textContent).not.toMatch(/\b(guarantee|guaranteed|returns?|profit|yield|interest|% )/i)
  })
})
