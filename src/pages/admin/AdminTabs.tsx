import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import GroupedNav from '../../components/GroupedNav'
import { adminGroups } from './adminGroups'
import { useAdminCounts } from './useAdminCounts'

/** Navigation shared by the admin pages, with counts of work waiting on admins. */
export default function AdminTabs({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  // Re-count when moving between admin pages, so a badge drops after a decision.
  const counts = useAdminCounts(pathname)
  return (
    <>
      <GroupedNav groups={adminGroups} counts={counts} pathname={pathname} />
      {children}
    </>
  )
}
