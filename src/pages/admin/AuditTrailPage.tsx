import { Stack, Typography } from '@mui/material'
import AuditTrail from '../../components/AuditTrail'

export default function AuditTrailPage() {
  return (
    <Stack spacing={2}>
      <Typography variant="h5">Audit trail</Typography>
      <Typography color="text.secondary">
        Every change the platform recorded: who made it, when, and what it was before and after. Entries are written by
        the database itself and cannot be edited or removed from here.
      </Typography>
      <AuditTrail />
    </Stack>
  )
}
