import DashboardOutlined from '@mui/icons-material/DashboardOutlined'
import PaymentsOutlined from '@mui/icons-material/PaymentsOutlined'
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined'
import PeopleOutlineOutlined from '@mui/icons-material/PeopleOutlineOutlined'
import SettingsOutlined from '@mui/icons-material/SettingsOutlined'
import type { NavGroup } from '../../components/GroupedNav'

/** Every admin screen belongs to exactly one group; AdminTabs.test.tsx checks none is missing. */
export const adminGroups: NavGroup[] = [
  { key: 'overview', label: 'Overview', icon: <DashboardOutlined />, items: [
    { to: '/admin/overview', label: 'Overview' },
    { to: '/admin/reversals', label: 'Refunds and reversals' },
  ] },
  { key: 'money', label: 'Money', icon: <PaymentsOutlined />, items: [
    { to: '/admin/deposits', label: 'Deposits' },
    { to: '/admin/withdrawals', label: 'Withdrawals' },
    { to: '/admin/farmers', label: 'Farmers' },
    { to: '/admin/referrals', label: 'Referrals' },
    { to: '/admin/commercial-sales', label: 'Commercial sales' },
    { to: '/admin/stock-losses', label: 'Stock losses' },
  ] },
  { key: 'trading', label: 'Trading & stock', icon: <Inventory2Outlined />, items: [
    { to: '/admin/prices', label: 'Prices' },
    { to: '/admin/buyback', label: 'Buy-backs' },
    { to: '/admin/bulk-offers', label: 'Bulk offers' },
    { to: '/admin/collections', label: 'Collections' },
    { to: '/admin/transfers', label: 'Transfers' },
    { to: '/admin/quarantine', label: 'Quarantine' },
  ] },
  { key: 'people', label: 'People', icon: <PeopleOutlineOutlined />, items: [
    { to: '/admin/kyc', label: 'Identity checks' },
    { to: '/admin/roles', label: 'Roles' },
    { to: '/admin/users', label: 'Users' },
    { to: '/admin/enquiries', label: 'Enquiries' },
    { to: '/admin/notification-problems', label: 'Notification problems' },
    { to: '/admin/audit-trail', label: 'Audit trail' },
  ] },
  { key: 'platform', label: 'Platform', icon: <SettingsOutlined />, items: [
    { to: '/admin/reports', label: 'Reports' },
    { to: '/admin/hubs', label: 'Hubs' },
    { to: '/admin/commodities', label: 'Commodities' },
    { to: '/admin/agreement-terms', label: 'Agreement terms' },
    { to: '/admin/website', label: 'Website' },
    { to: '/admin/settings', label: 'Settings' },
  ] },
]
