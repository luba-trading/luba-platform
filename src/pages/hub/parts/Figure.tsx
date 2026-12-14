import { Box, Typography } from '@mui/material'
import { formatKg } from '../../../lib/format'

export function Figure({ label, grams, warn }: { label: string; grams: number; warn?: boolean }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography color={warn ? 'warning.main' : undefined}>{formatKg(grams)}</Typography>
    </Box>
  )
}
