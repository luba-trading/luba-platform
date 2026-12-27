import { BrowserRouter, Link as RouterLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import {
  Alert, AppBar, BottomNavigation, BottomNavigationAction, Box, Button, CircularProgress, Container, CssBaseline,
  Paper, ThemeProvider, Toolbar, Typography, useMediaQuery,
} from '@mui/material'
import HomeOutlined from '@mui/icons-material/HomeOutlined'
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined'
import AccountBalanceWalletOutlined from '@mui/icons-material/AccountBalanceWalletOutlined'
import AdminPanelSettingsOutlined from '@mui/icons-material/AdminPanelSettingsOutlined'
import WarehouseOutlined from '@mui/icons-material/WarehouseOutlined'
import AgricultureOutlined from '@mui/icons-material/AgricultureOutlined'
import GroupsOutlined from '@mui/icons-material/GroupsOutlined'
import Inventory2Outlined from '@mui/icons-material/Inventory2Outlined'
import FactCheckOutlined from '@mui/icons-material/FactCheckOutlined'
import { theme, brand } from '../theme'
import { restrictionPhrase } from '../lib/accountStatus'
import { AuthProvider, useAuth } from '../auth/AuthProvider'
import { RequireAuth } from '../auth/RequireAuth'
import { peekIdleSignOutFlag } from '../auth/idle'
import { RequireRole } from '../auth/RequireRole'
import { NotForStaff } from '../auth/NotForStaff'
import { isStaff } from '../lib/roles'
import SignIn from '../pages/SignIn'
import Dashboard from '../pages/Dashboard'
import Market from '../pages/Market'
import Wallet from '../pages/Wallet'
import Kyc from '../pages/Kyc'
import Portfolio from '../pages/Portfolio'
import Buyback from '../pages/Buyback'
import Marketplace from '../pages/Marketplace'
import NotFoundPublic, { NotFoundMessage } from '../pages/NotFound'
import Notifications from '../pages/Notifications'
import Account from '../pages/Account'
import ChangePassword from '../pages/ChangePassword'
import ResetPassword from '../pages/ResetPassword'
import Receipts from '../pages/Receipts'
import Statement from '../pages/Statement'
import FarmerAccount from '../pages/FarmerAccount'
import Referrals from '../pages/Referrals'
import BulkOffers from '../pages/BulkOffers'
import AdminTabs from '../pages/admin/AdminTabs'
import { lazy, type ReactNode } from 'react'
import LandingPage from '../pages/LandingPage'
import ContactPage from '../pages/ContactPage'
import { LazyPage } from './LazyPage'

// Staff screens are downloaded only when somebody opens one, so investors on
// mobile data do not pay for them.
const AdminReferrals = lazy(() => import('../pages/admin/Referrals'))
const AdminBulkOffers = lazy(() => import('../pages/admin/BulkOffers'))
const AdminCommercialSales = lazy(() => import('../pages/admin/CommercialSales'))
const AdminTransfers = lazy(() => import('../pages/admin/Transfers'))
const AuditorPortal = lazy(() => import('../pages/auditor/AuditorPortal'))
const Deposits = lazy(() => import('../pages/admin/Deposits'))
const AdminOverview = lazy(() => import('../pages/admin/Overview'))
const AdminKyc = lazy(() => import('../pages/admin/Kyc'))
const AdminWithdrawals = lazy(() => import('../pages/admin/Withdrawals'))
const StockLosses = lazy(() => import('../pages/admin/StockLosses'))
const AdminPrices = lazy(() => import('../pages/admin/Prices'))
const AdminQuarantine = lazy(() => import('../pages/admin/Quarantine'))
const AdminCollections = lazy(() => import('../pages/admin/Collections'))
const AdminFarmerPayouts = lazy(() => import('../pages/admin/FarmerPayouts'))
const AdminReversals = lazy(() => import('../pages/admin/Reversals'))
const AdminRoleRequests = lazy(() => import('../pages/admin/RoleRequests'))
const AdminBuyback = lazy(() => import('../pages/admin/Buyback'))
const AdminUsers = lazy(() => import('../pages/admin/Users'))
const AdminReports = lazy(() => import('../pages/admin/Reports'))
const NotificationProblems = lazy(() => import('../pages/admin/NotificationProblems'))
const AdminWebsite = lazy(() => import('../pages/admin/Website'))
const AdminSettings = lazy(() => import('../pages/admin/PlatformSettings'))
const AdminAuditTrail = lazy(() => import('../pages/admin/AuditTrailPage'))
const AdminEnquiries = lazy(() => import('../pages/admin/Enquiries'))
const AdminAgreementTerms = lazy(() => import('../pages/admin/AgreementTerms'))
const AdminCatalog = lazy(() => import('../pages/admin/Catalog'))
const Hub = lazy(() => import('../pages/hub/Hub'))

// The bar stays at three investor tabs so hub and admin roles can add theirs
// without crowding a small phone. Portfolio and Receipts are reached from Home
// and Wallet instead — they are places you go to look something up, not tabs you
// live in.
const investorNav = [
  { to: '/', label: 'Home', icon: <HomeOutlined /> },
  { to: '/market', label: 'Market', icon: <StorefrontOutlined /> },
  { to: '/wallet', label: 'Wallet', icon: <AccountBalanceWalletOutlined /> },
]
const hubNav = { to: '/hub', label: 'Hub', icon: <WarehouseOutlined /> }
const farmerNav = { to: '/farmer', label: 'My produce', icon: <AgricultureOutlined /> }
const agentNav = { to: '/referrals', label: 'Referrals', icon: <GroupsOutlined /> }
const bulkNav = { to: '/bulk-offers', label: 'Bulk offers', icon: <Inventory2Outlined /> }
const auditorNav = { to: '/auditor', label: 'Audit', icon: <FactCheckOutlined /> }
const adminNav = { to: '/admin/overview', label: 'Admin', icon: <AdminPanelSettingsOutlined /> }

/** Tells an investor when their account is limited, without saying why (that is for staff). */
function AccountNotice() {
  const { profile } = useAuth()
  if (!profile || profile.account_status === 'active') return null
  const text =
    profile.account_status === 'restricted'
      ? `Some things are limited on your account: ${profile.restrictions.map((r) => restrictionPhrase[r]).join(', ')}. You can still see your holdings and wallet. Please contact Luba support.`
      : profile.account_status === 'suspended'
        ? 'Your account is suspended. Please contact Luba support.'
        : 'Your account is closed.'
  return <Alert severity={profile.account_status === 'restricted' ? 'warning' : 'error'} sx={{ mb: 2 }}>{text}</Alert>
}

function Shell({ children }: { children: ReactNode }) {
  const { signOut, profile, hasRole } = useAuth()
  const { pathname } = useLocation()
  // Staff (admins, hub managers, auditors) run the platform and do not trade, so they
  // get only the screens for their work: no Home, Market or Wallet.
  //
  // A farmer who is not staff gets their own tabs. Not Home: that is the
  // investor dashboard — portfolio value, cost, gain — and for somebody who
  // delivers maize it is a screen of zeros. Market stays because the price a
  // farmer is offered is the number that matters to them, and Wallet stays
  // because it is where any money paid to them lands.
  const nav = isStaff(hasRole)
    ? [
        ...(hasRole('platform_admin') ? [adminNav] : []),
        ...(hasRole('hub_manager') || hasRole('platform_admin') ? [hubNav] : []),
        ...(hasRole('auditor') && !hasRole('platform_admin') ? [auditorNav] : []),
        ...(hasRole('marketing_agent') ? [agentNav] : []),
      ]
    : [
        ...(hasRole('farmer') ? [farmerNav, investorNav[1], investorNav[2]] : investorNav),
        ...(hasRole('marketing_agent') ? [agentNav] : []),
        ...(hasRole('bulk_buyer') ? [bulkNav] : []),
      ]
  const isActive = (to: string) => (to === adminNav.to ? pathname.startsWith('/admin') : pathname === to)
  const mobile = useMediaQuery(theme.breakpoints.down('sm'))

  return (
    <Box sx={{ minHeight: '100dvh', pb: mobile ? 9 : 4 }}>
      <AppBar position="sticky" color="inherit" sx={{ bgcolor: '#fff', borderBottom: `1px solid ${brand.line}` }}>
        <Toolbar sx={{ gap: 1 }}>
          <Typography variant="h3" component="span" sx={{ flex: mobile ? 1 : 'none', mr: 3 }}>Luba</Typography>
          {!mobile && nav.map((n) => (
            <Button key={n.to} component={RouterLink} to={n.to}
              color={isActive(n.to) ? 'primary' : 'inherit'}>{n.label}</Button>
          ))}
          {!mobile && <Box sx={{ flex: 1 }} />}
          {!mobile && profile?.email && <Typography variant="body2" color="text.secondary">{profile.email}</Typography>}
          {isStaff(hasRole) && (
            <Button color="inherit" component={RouterLink} to="/account/password">Password</Button>
          )}
          <Button color="inherit" onClick={() => void signOut()}>Sign out</Button>
        </Toolbar>
      </AppBar>

      <Container maxWidth="md" sx={{ pt: 3 }}>
        <AccountNotice />
        {children}
      </Container>

      {mobile && (
        <Paper sx={{ position: 'fixed', bottom: 0, left: 0, right: 0, borderRadius: 0, pb: 'env(safe-area-inset-bottom)' }}>
          <BottomNavigation showLabels value={nav.find((n) => isActive(n.to))?.to ?? false}>
            {nav.map((n) => (
              <BottomNavigationAction key={n.to} component={RouterLink} to={n.to} value={n.to} label={n.label} icon={n.icon} />
            ))}
          </BottomNavigation>
        </Paper>
      )}
    </Box>
  )
}

const guarded = (page: ReactNode) => <RequireAuth><Shell>{page}</Shell></RequireAuth>
// Screens for trading and for being a customer. Staff are sent to their own work instead.
const investorOnly = (page: ReactNode) => guarded(<NotForStaff>{page}</NotForStaff>)
const adminOnly = (page: ReactNode) =>
  guarded(<RequireRole role="platform_admin"><AdminTabs><LazyPage>{page}</LazyPage></AdminTabs></RequireRole>)

/**
 * The root URL is public for signed-out visitors and remains the dashboard
 * entry point for existing signed-in users. This preserves old bookmarks.
 */
function RootRoute() {
  const { session, loading } = useAuth()
  if (loading) {
    return <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>
  }
  if (session) return investorOnly(<Dashboard />)
  // Signed out for inactivity: say so on the sign-in screen, as every page did before
  // there was a landing page. Anyone else signed out sees the landing page.
  return peekIdleSignOutFlag() ? <Navigate to="/sign-in" replace /> : <LandingPage />
}

/** An address that is not a screen: inside the app when signed in, on the public site otherwise. */
function NotFoundRoute() {
  const { session, loading } = useAuth()
  if (loading) {
    return <Box sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>
  }
  return session ? guarded(<NotFoundMessage signedIn />) : <NotFoundPublic />
}

export default function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<RootRoute />} />
            <Route path="/sign-in" element={<SignIn />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/account/password" element={guarded(<ChangePassword />)} />
            <Route path="/login" element={<Navigate to="/sign-in" replace />} />
            <Route path="/register" element={<SignIn />} />
            <Route path="/app" element={<Navigate to="/" replace />} />
            <Route path="/about" element={<LandingPage />} />
            <Route path="/how-it-works" element={<LandingPage />} />
            <Route path="/commodities" element={<LandingPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/market" element={investorOnly(<Market />)} />
            <Route path="/wallet" element={guarded(<Wallet />)} />
            <Route path="/portfolio" element={guarded(<Portfolio />)} />
            <Route path="/buyback" element={investorOnly(<Buyback />)} />
            <Route path="/marketplace" element={investorOnly(<Marketplace />)} />
            <Route path="/receipts" element={guarded(<Receipts />)} />
            <Route path="/statement" element={guarded(<Statement />)} />
            <Route path="/kyc" element={investorOnly(<Kyc />)} />
            <Route path="/account" element={investorOnly(<Account />)} />
            <Route path="/notifications" element={investorOnly(<Notifications />)} />
            <Route path="/farmer" element={guarded(<FarmerAccount />)} />
            <Route path="/referrals" element={guarded(<RequireRole role="marketing_agent"><Referrals /></RequireRole>)} />
            <Route path="/bulk-offers" element={guarded(<RequireRole role="bulk_buyer"><BulkOffers /></RequireRole>)} />
            <Route path="/auditor" element={guarded(<RequireRole role={['auditor', 'platform_admin']}><LazyPage><AuditorPortal /></LazyPage></RequireRole>)} />
            <Route path="/admin" element={<Navigate to="/admin/overview" replace />} />
            <Route path="/admin/overview" element={adminOnly(<AdminOverview />)} />
            <Route path="/admin/deposits" element={adminOnly(<Deposits />)} />
            <Route path="/admin/kyc" element={adminOnly(<AdminKyc />)} />
            <Route path="/admin/withdrawals" element={adminOnly(<AdminWithdrawals />)} />
            <Route path="/admin/stock-losses" element={adminOnly(<StockLosses />)} />
            <Route path="/admin/prices" element={adminOnly(<AdminPrices />)} />
            <Route path="/admin/quarantine" element={adminOnly(<AdminQuarantine />)} />
            <Route path="/admin/collections" element={adminOnly(<AdminCollections />)} />
            <Route path="/admin/farmers" element={adminOnly(<AdminFarmerPayouts />)} />
            <Route path="/admin/users" element={adminOnly(<AdminUsers />)} />
            <Route path="/admin/notification-problems" element={adminOnly(<NotificationProblems />)} />
            <Route path="/admin/reports" element={adminOnly(<AdminReports />)} />
            <Route path="/admin/reversals" element={adminOnly(<AdminReversals />)} />
            <Route path="/admin/roles" element={adminOnly(<AdminRoleRequests />)} />
            <Route path="/admin/hubs" element={adminOnly(<AdminCatalog key="hubs" kind="hubs" />)} />
            <Route path="/admin/commodities" element={adminOnly(<AdminCatalog key="commodities" kind="commodities" />)} />
            <Route path="/admin/website" element={adminOnly(<AdminWebsite />)} />
            <Route path="/admin/settings" element={adminOnly(<AdminSettings />)} />
            <Route path="/admin/audit-trail" element={adminOnly(<AdminAuditTrail />)} />
            <Route path="/admin/enquiries" element={adminOnly(<AdminEnquiries />)} />
            <Route path="/admin/agreement-terms" element={adminOnly(<AdminAgreementTerms />)} />
            <Route path="/admin/referrals" element={adminOnly(<AdminReferrals />)} />
            <Route path="/admin/transfers" element={adminOnly(<AdminTransfers />)} />
            <Route path="/admin/bulk-offers" element={adminOnly(<AdminBulkOffers />)} />
            <Route path="/admin/commercial-sales" element={adminOnly(<AdminCommercialSales />)} />
            <Route path="/admin/buyback" element={adminOnly(<AdminBuyback />)} />
            <Route path="/hub" element={guarded(<RequireRole role={['hub_manager', 'platform_admin']}><LazyPage><Hub /></LazyPage></RequireRole>)} />
            <Route path="*" element={<NotFoundRoute />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  )
}
