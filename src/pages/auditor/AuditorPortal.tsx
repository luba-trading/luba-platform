import { Alert, Box, Stack, Typography } from '@mui/material'
import Reports from '../admin/Reports'

/**
 * Read-only portal for auditors/regulators (proposal §3).
 * Uses the same report views as admin, but is reachable without platform_admin role.
 * All underlying RPCs are read-only and gated to can_read_all() (admin/auditor).
 */
export default function AuditorPortal() {
  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h3" component="h1">Auditor portal</Typography>
        <Typography variant="body2" color="text.secondary">
          Read-only access to platform reports, transaction and stock movement logs, farmer settlements, KYC audit trail, notification dispatch records, and executive summaries.
        </Typography>
      </Box>
      <Alert severity="info">
        You have read-only access. No records can be modified from this portal. Exports are CSV files for regulatory review.
      </Alert>
      <Reports />
    </Stack>
  )
}
