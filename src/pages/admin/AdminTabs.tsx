import { useEffect, useState, type ReactNode } from 'react'
import { Link as RouterLink, useLocation } from 'react-router-dom'
import { Badge, Box, Tab, Tabs } from '@mui/material'
import { supabase } from '../../lib/supabase'

const tabs = [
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
  const [counts, setCounts] = useState<Record<string, number>>({})

  // Re-count when moving between admin pages, so a badge drops after a decision.
  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.from('kyc_submissions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
      supabase.from('withdrawal_requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'approved']),
      supabase.rpc('list_quarantined_lots'),
      supabase.from('collection_requests').select('id', { count: 'exact', head: true }).in('status', ['requested', 'locked']),
      supabase.rpc('list_role_change_requests', { _pending_only: true }),
      supabase.rpc('list_buyback_queue'),
      supabase.from('bulk_purchase_offers').select('id', { count: 'exact', head: true }).in('status', ['pending', 'under_review']),
      supabase.from('hub_transfers').select('id', { count: 'exact', head: true }).eq('status', 'requested'),
    ]).then(([k, w, q, c, rr, bb, bo, tr]) => {
      if (active) setCounts({
        '/admin/kyc': k.count ?? 0, '/admin/withdrawals': w.count ?? 0,
        '/admin/quarantine': q.data?.length ?? 0, '/admin/collections': c.count ?? 0,
        '/admin/roles': rr.data?.length ?? 0,
        // Only open requests: a quoted one is waiting on the investor, not on an admin.
        '/admin/buyback': (bb.data as { status?: string }[] | null)?.filter((r) => r.status === 'open').length ?? 0,
        '/admin/bulk-offers': bo.count ?? 0,
        '/admin/transfers': tr.count ?? 0,
      })
    })
    return () => { active = false }
  }, [pathname])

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
