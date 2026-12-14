import { type ReactNode } from 'react'
import { TableCell } from '@mui/material'

export function Cells({ children, right }: { children: ReactNode; right?: boolean }) {
  return <TableCell align={right ? 'right' : 'left'} sx={{ whiteSpace: 'nowrap' }}>{children}</TableCell>
}
