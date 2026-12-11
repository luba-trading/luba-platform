import { Navigate } from 'react-router-dom'
import { Box, CircularProgress } from '@mui/material'
import type { ReactNode } from 'react'
import { useAuth } from './AuthProvider'
import type { AppRole } from '../lib/types'

/**
 * Screen-level guard only: it keeps the wrong role from seeing a page.
 * The real enforcement is RLS and the SECURITY DEFINER functions in the database.
 * Use inside RequireAuth.
 */
export function RequireRole({ role, children }: { role: AppRole | AppRole[]; children: ReactNode }) {
  const { profileReady, hasRole } = useAuth()

  if (!profileReady) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: '60vh' }}>
        <CircularProgress />
      </Box>
    )
  }
  if (!(Array.isArray(role) ? role : [role]).some(hasRole)) return <Navigate to="/" replace />
  return <>{children}</>
}
