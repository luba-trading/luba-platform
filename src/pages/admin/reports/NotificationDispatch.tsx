import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime } from '../../../lib/format'
import type { NotificationDispatchRow } from '../../../lib/types'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

const notifColor = { sent: 'success', pending: 'warning', sending: 'info', failed: 'error' } as const

export function NotificationDispatch() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<NotificationDispatchRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_notification_dispatch', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as NotificationDispatchRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-notifications-${from}-to-${to}.csv`, [
    ['Created', 'Recipient', 'Contact', 'Channel', 'Template', 'Status', 'Attempts', 'Sent at', 'Provider ref', 'Last error'],
    ...rows.map((r) => [r.created_at, r.recipient_name, r.recipient_contact, r.channel, r.template, r.status, r.attempts, r.sent_at, r.provider_reference, r.last_error]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Notification dispatch log (SMS/email outbox). Read-only.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No notifications in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <Cells>Created</Cells><Cells>Recipient</Cells><Cells>Channel</Cells><Cells>Template</Cells>
                <Cells>Status</Cells><Cells right>Attempts</Cells><Cells>Sent</Cells><TableCell>Last error</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <Cells>{dateTime(r.created_at)}</Cells>
                  <TableCell>
                    <Typography variant="body2">{r.recipient_name ?? '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.recipient_contact ?? ''}</Typography>
                  </TableCell>
                  <Cells>{r.channel}</Cells><Cells>{r.template}</Cells>
                  <Cells><Chip size="small" color={(notifColor as Record<string, 'success'|'warning'|'info'|'error'>)[r.status] ?? 'default'} label={r.status} /></Cells>
                  <Cells right>{r.attempts}</Cells>
                  <Cells>{r.sent_at ? dateTime(r.sent_at) : '—'}</Cells>
                  <TableCell sx={{ maxWidth: 260 }}>{r.last_error ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
