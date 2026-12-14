import { useState } from 'react'
import { Stack, TextField } from '@mui/material'

/** A calendar day in Kampala as YYYY-MM-DD, `daysAgo` days back. */
export const kampalaDay = (daysAgo = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kampala' }).format(new Date(Date.now() - daysAgo * 86_400_000))

/** The date range every dated report shares. */
export function useRange() {
  const [from, setFrom] = useState(() => kampalaDay(29))
  const [to, setTo] = useState(() => kampalaDay(0))
  const valid = from !== '' && to !== '' && from <= to
  const picker = (
    <Stack direction="row" spacing={2} data-print="hide">
      <TextField label="From" type="date" size="small" value={from} onChange={(e) => setFrom(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
      <TextField label="To" type="date" size="small" value={to} onChange={(e) => setTo(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }} />
    </Stack>
  )
  return { from, to, valid, picker }
}
