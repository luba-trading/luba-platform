import { useEffect, useState, type ReactNode } from 'react'
import { Link as RouterLink, useLocation } from 'react-router-dom'
import { Badge, Box, Tab, Tabs } from '@mui/material'
import { supabase } from '../../lib/supabase'

const tabs = [
  { to: '/admin/deposits', label: 'Deposits' },
  { to: '/admin/kyc', label: 'Identity checks' },
] as const

/** Sub-navigation shared by the admin pages, with a count of identity checks waiting for review. */
export default function AdminTabs({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const [pendingKyc, setPendingKyc] = useState(0)

  // Re-count when moving between admin pages, so the badge drops after a decision.
  useEffect(() => {
    let active = true
    void supabase.from('kyc_submissions').select('id', { count: 'exact', head: true })
      .eq('status', 'pending')
      .then(({ count }) => { if (active) setPendingKyc(count ?? 0) })
    return () => { active = false }
  }, [pathname])

  const current = tabs.find((t) => pathname.startsWith(t.to))?.to ?? false

  return (
    <>
      <Box sx={{ borderBottom: 1, borderColor: 'divider', mb: 3 }}>
        <Tabs value={current} variant="scrollable" scrollButtons={false}>
          {tabs.map((t) => (
            <Tab key={t.to} component={RouterLink} to={t.to} value={t.to}
              label={t.to === '/admin/kyc'
                ? <Badge color="error" badgeContent={pendingKyc} sx={{ '& .MuiBadge-badge': { right: -14 } }}>{t.label}</Badge>
                : t.label} />
          ))}
        </Tabs>
      </Box>
      {children}
    </>
  )
}
