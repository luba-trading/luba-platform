import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DashboardOutlined from '@mui/icons-material/DashboardOutlined'
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined'
import GroupedNav, { type NavGroup } from './GroupedNav'

const groups: NavGroup[] = [
  { key: 'a', label: 'Alpha', icon: <DashboardOutlined />, items: [{ to: '/x/one', label: 'One' }] },
  { key: 'b', label: 'Beta', icon: <PaymentsOutlined />, items: [{ to: '/x/two', label: 'Two' }, { to: '/x/three', label: 'Three' }] },
]

describe('GroupedNav', () => {
  it('hands the icon straight to the chip so it gets the chip\u2019s icon styling', () => {
    // Wrapping the icon in a fragment makes React warn ("Invalid prop `className` supplied to
    // React.Fragment", which fails the demo smoke test) and drops the class the chip adds.
    const { container } = render(
      <MemoryRouter><GroupedNav groups={groups} counts={{}} pathname="/x/two" /></MemoryRouter>)
    expect(container.querySelectorAll('svg.MuiChip-icon')).toHaveLength(groups.length)
  })

  it('adds up the work waiting inside a group on its badge', () => {
    render(<MemoryRouter><GroupedNav groups={groups} counts={{ '/x/two': 2, '/x/three': 3 }} pathname="/x/one" /></MemoryRouter>)
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  it('shows the screens of the current group only, and none for a single-screen group', () => {
    const { unmount } = render(<MemoryRouter><GroupedNav groups={groups} counts={{}} pathname="/x/two" /></MemoryRouter>)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Two', 'Three'])
    unmount()
    render(<MemoryRouter><GroupedNav groups={groups} counts={{}} pathname="/x/one" /></MemoryRouter>)
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
  })
})
