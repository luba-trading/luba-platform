import { BrowserRouter, Link as RouterLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import {
  AppBar, BottomNavigation, BottomNavigationAction, Box, Button, Container, CssBaseline,
  Paper, ThemeProvider, Toolbar, Typography, useMediaQuery,
} from '@mui/material'
import HomeOutlined from '@mui/icons-material/HomeOutlined'
import StorefrontOutlined from '@mui/icons-material/StorefrontOutlined'
import AccountBalanceWalletOutlined from '@mui/icons-material/AccountBalanceWalletOutlined'
import { theme, brand } from '../theme'
import { AuthProvider, useAuth } from '../auth/AuthProvider'
import { RequireAuth } from '../auth/RequireAuth'
import SignIn from '../pages/SignIn'
import Dashboard from '../pages/Dashboard'
import Market from '../pages/Market'
import Wallet from '../pages/Wallet'
import Kyc from '../pages/Kyc'
import type { ReactNode } from 'react'

const nav = [
  { to: '/', label: 'Home', icon: <HomeOutlined /> },
  { to: '/market', label: 'Market', icon: <StorefrontOutlined /> },
  { to: '/wallet', label: 'Wallet', icon: <AccountBalanceWalletOutlined /> },
]

function Shell({ children }: { children: ReactNode }) {
  const { signOut, profile } = useAuth()
  const { pathname } = useLocation()
  const mobile = useMediaQuery(theme.breakpoints.down('sm'))

  return (
    <Box sx={{ minHeight: '100dvh', pb: mobile ? 9 : 4 }}>
      <AppBar position="sticky" color="inherit" sx={{ bgcolor: '#fff', borderBottom: `1px solid ${brand.line}` }}>
        <Toolbar sx={{ gap: 1 }}>
          <Typography variant="h3" component="span" sx={{ flex: mobile ? 1 : 'none', mr: 3 }}>Luba</Typography>
          {!mobile && nav.map((n) => (
            <Button key={n.to} component={RouterLink} to={n.to}
              color={pathname === n.to ? 'primary' : 'inherit'}>{n.label}</Button>
          ))}
          {!mobile && <Box sx={{ flex: 1 }} />}
          {!mobile && profile?.email && <Typography variant="body2" color="text.secondary">{profile.email}</Typography>}
          <Button color="inherit" onClick={() => void signOut()}>Sign out</Button>
        </Toolbar>
      </AppBar>

      <Container maxWidth="md" sx={{ pt: 3 }}>{children}</Container>

      {mobile && (
        <Paper sx={{ position: 'fixed', bottom: 0, left: 0, right: 0, borderRadius: 0, pb: 'env(safe-area-inset-bottom)' }}>
          <BottomNavigation showLabels value={pathname}>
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

export default function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/sign-in" element={<SignIn />} />
            <Route path="/" element={guarded(<Dashboard />)} />
            <Route path="/market" element={guarded(<Market />)} />
            <Route path="/wallet" element={guarded(<Wallet />)} />
            <Route path="/kyc" element={guarded(<Kyc />)} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  )
}
