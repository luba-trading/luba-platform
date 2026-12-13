import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AttentionList, CompositionBar, SplitBar, Stat } from './dashboard'

const wrap = (ui: React.ReactNode) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('AttentionList', () => {
  it('shows only items with work waiting, with their counts', () => {
    wrap(<AttentionList items={[
      { to: '/a', label: 'Alpha', count: 3, tone: 'error' },
      { to: '/b', label: 'Beta', count: 0, tone: 'info' },
    ]} />)
    expect(screen.getByText('Alpha')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.queryByText('Beta')).not.toBeInTheDocument()
  })

  it('says everything is caught up when nothing waits', () => {
    wrap(<AttentionList items={[{ to: '/a', label: 'Alpha', count: 0, tone: 'error' }]} caughtUp="All clear." />)
    expect(screen.getByText('You’re all caught up')).toBeInTheDocument()
    expect(screen.getByText('All clear.')).toBeInTheDocument()
  })

  it('links to a section of the same page when `to` is an anchor', () => {
    wrap(<AttentionList items={[{ to: '#hub-transfers', label: 'Transfers', count: 1, tone: 'info' }]} />)
    expect(screen.getByText('Transfers').closest('a')).toHaveAttribute('href', '#hub-transfers')
  })
})

describe('Stat, SplitBar, CompositionBar', () => {
  it('renders a stat with its note and action', () => {
    wrap(<Stat label="Wallet" value="UGX 5" note="a note" action={<button>Go</button>} />)
    expect(screen.getByText('UGX 5')).toBeInTheDocument()
    expect(screen.getByText('a note')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Go' })).toBeInTheDocument()
  })

  it('splits a bar in proportion and survives a zero total', () => {
    wrap(<SplitBar left={0} right={0} leftLabel="L" rightLabel="R" ariaLabel="empty bar" />)
    expect(screen.getByRole('img', { name: 'empty bar' })).toBeInTheDocument()
  })

  it('leaves zero-sized parts out of a composition bar, and draws nothing when all are zero', () => {
    const { container, rerender } = wrap(
      <CompositionBar format={String} ariaLabel="mix" parts={[{ label: 'Maize', value: 3 }, { label: 'Beans', value: 0 }]} />)
    expect(screen.getByText(/Maize · 3/)).toBeInTheDocument()
    expect(screen.queryByText(/Beans/)).not.toBeInTheDocument()
    rerender(<MemoryRouter><CompositionBar format={String} ariaLabel="mix" parts={[{ label: 'Maize', value: 0 }]} /></MemoryRouter>)
    expect(container.querySelector('[role="img"]')).toBeNull()
  })
})
