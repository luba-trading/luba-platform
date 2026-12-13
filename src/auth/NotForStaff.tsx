import { Navigate } from 'react-router-dom'
import { Box, CircularProgress } from '@mui/material'
import type { ReactNode } from 'react'
import { useAuth } from './AuthProvider'
import { isStaff, staffHome } from '../lib/roles'

/**
 * Keeps staff (admins, hub managers, auditors) out of the screens that exist for trading and
 * onboarding as a customer, and sends them to the screen their role is for instead.
 *
 * Screen-level only: the database refuses staff trades and deposits whatever this does. It waits
 * for the profile first, so a staff member never sees a flash of the investor dashboard.
 * Wallet and Portfolio are deliberately not behind it: anyone who still holds money or produce
 * from before staff stopped trading has to be able to reach them to cash out.
 */
export function NotForStaff({ children }: { children: ReactNode }) {
  const { profileReady, hasRole } = useAuth()

  if (!profileReady) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}>
        <CircularProgress />
      </Box>
    )
  }
  if (isStaff(hasRole)) return <Navigate to={staffHome(hasRole)} replace />
  return <>{children}</>
}
