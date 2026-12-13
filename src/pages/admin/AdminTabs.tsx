import type { ReactNode } from 'react'
import { Link as RouterLink, useLocation } from 'react-router-dom'
import { Badge, Box, Tab, Tabs } from '@mui/material'
import { useAdminCounts } from './useAdminCounts'

const tabs = [
  { to: '/admin/overview', label: 'Overview' },
  { to: '/admin/deposits', label: 'Deposits' },
  { to: '/admin/withdrawals', label: 'Withdrawals' },
  { to: '/admin/buyback', label: 'Buy-backs' },
  { to: '/admin/collections', label: 'Collections' },
  { to: '/admin/farmers', label: 'Farmers' },
  { to: '/admin/transfers', label: 'Transfers' },
  { to: '/admin/referrals', label: 'Referrals' },
  { to: '/admin/bulk-offers', label: 'Bulk offers' },
  { to: '/admin/kyc', label: 'Identity checks' },
  { to: '/admin/roles', label: 'Roles' },
  { to: '/admin/prices', label: 'Prices' },
  { to: '/admin/quarantine', label: 'Quarantine' },
  { to: '/admin/users', label: 'Users' },
  { to: '/admin/reports', label: 'Reports' },
  { to: '/admin/website', label: 'Website' },
] as const

/** Sub-navigation shared by the admin pages, with counts of work waiting on admins. */
export default function AdminTabs({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  // Re-count when moving between admin pages, so a badge drops after a decision.
  const counts = useAdminCounts(pathname)

  const current = tabs.find((t) => pathname.startsWith(t.to))?.to ?? false

  return (
    <>
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
        <Tabs value={current} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>
          {tabs.map((t) => (
            <Tab key={t.to} component={RouterLink} to={t.to} value={t.to}
              label={counts[t.to]
                ? <Badge color="error" badgeContent={counts[t.to]} sx={{ '& .MuiBadge-badge': { right: -14 } }}>{t.label}</Badge>
                : t.label} />
          ))}
        </Tabs>
      </Box>
      {children}
    </>
  )
}
