import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import LandingPage from './LandingPage'

function setup(path = '/') {
  return render(<MemoryRouter initialEntries={[path]}><LandingPage /></MemoryRouter>)
}

describe('LandingPage', () => {
  it('sends the call-to-action buttons to sign-up and sign-in', () => {
    setup()
    const hrefOf = (name: RegExp) => screen.getAllByRole('link', { name }).map((a) => a.getAttribute('href'))
    expect(hrefOf(/^Get started/)).toContain('/register')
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

  it('has exactly one h1', () => {
    setup()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('does not promise returns, prices or yields', () => {
    const { container } = setup()
    expect(container.textContent).not.toMatch(/\b(guarantee|guaranteed|returns?|profit|yield|interest|% )/i)
  })
})
