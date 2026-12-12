import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Button, Chip, LinearProgress, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateTime, formatKg } from '../../lib/format'
import type { HubTransfer, HubTransferStatus } from '../../lib/types'

const statusColor = (s: HubTransferStatus) => ({
  requested: 'info',
  approved: 'info',
  in_transit: 'warning',
  partially_received: 'warning',
  received: 'success',
  cancelled: 'default',
}[s] as 'info' | 'warning' | 'success' | 'default')

async function fetchTransfers(filter: 'all' | HubTransferStatus) {
  const { data, error } = await supabase.rpc('list_hub_transfers', {
    _hub_id: null,
    _status: filter === 'all' ? null : filter,
    _limit: 200,
  })
  return { error: error?.message ?? null, rows: (data ?? []) as HubTransfer[] }
}

export default function AdminTransfers() {
  const [rows, setRows] = useState<HubTransfer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<'all' | HubTransferStatus>('all')
  const [busy, setBusy] = useState<string | null>(null)

  const apply = useCallback((d: Awaited<ReturnType<typeof fetchTransfers>>) => {
    setError(d.error)
    setRows(d.rows)
    setLoading(false)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    apply(await fetchTransfers(filter))
  }, [apply, filter])

  useEffect(() => {
    let active = true
    void fetchTransfers(filter).then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [filter, apply])

  const run = async (id: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(id)
    setError(null)
    const { error: e } = await fn()
    setBusy(null)
    if (e) { setError(e.message); return }
    await load()
  }

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between' }}>
        <div>
          <Typography variant="h3" component="h2">Transfers</Typography>
          <Typography variant="body2" color="text.secondary">
            Inter-warehouse transfer requests. Dispatch/receive are performed by the relevant hub manager (or an admin) from the Hub page; admins can approve or close discrepancies here.
          </Typography>
        </div>
        <TextField select size="small" label="Status" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} sx={{ minWidth: 180 }}>
          <MenuItem value="all">All</MenuItem>
          {(['requested', 'approved', 'in_transit', 'partially_received', 'received', 'cancelled'] as const).map((s) => (
            <MenuItem key={s} value={s}>{s.replace(/_/g, ' ')}</MenuItem>
          ))}
        </TextField>
      </Stack>

      {loading && <LinearProgress />}
      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}

      {!loading && rows.length === 0 && <Paper sx={{ p: 3 }}><Typography color="text.secondary">No transfers.</Typography></Paper>}

      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Route</TableCell>
                <TableCell>Commodity</TableCell>
                <TableCell align="right">Requested</TableCell>
                <TableCell align="right">Dispatched</TableCell>
                <TableCell align="right">Received</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Notes</TableCell>
                <TableCell>Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((t) => {
                const remaining = t.dispatched_grams - t.received_grams - t.discrepancy_grams
                const isBusy = busy === t.id
                return (
                  <TableRow key={t.id}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(t.requested_at)}</TableCell>
                    <TableCell>
                      <Typography variant="body2">{t.source_hub_name} → {t.destination_hub_name}</Typography>
                      <Typography variant="caption" color="text.secondary">{t.owner_kind} stock{t.reference ? ` · ${t.reference}` : ''}</Typography>
                    </TableCell>
                    <TableCell>{t.commodity_name}</TableCell>
                    <TableCell align="right">{formatKg(t.requested_grams)}</TableCell>
                    <TableCell align="right">{t.dispatched_grams ? formatKg(t.dispatched_grams) : '—'}</TableCell>
                    <TableCell align="right">
                      {t.received_grams ? formatKg(t.received_grams) : '—'}
                      {t.discrepancy_grams > 0 ? <Typography variant="caption" sx={{ display: 'block' }} color="warning.main">disc. {formatKg(t.discrepancy_grams)}</Typography> : null}
                    </TableCell>
                    <TableCell><Chip size="small" label={t.status.replace(/_/g, ' ')} color={statusColor(t.status)} /></TableCell>
                    <TableCell sx={{ maxWidth: 240 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>
                        {[t.note, t.receipt_note, t.cancel_reason ? `Cancelled: ${t.cancel_reason}` : null].filter(Boolean).join('\n') || '—'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={1}>
                        {t.status === 'requested' && (
                          <Button size="small" variant="contained" disabled={isBusy}
                            onClick={() => void run(t.id, () => supabase.rpc('approve_hub_transfer', { _transfer_id: t.id }))}>
                            Approve
                          </Button>
                        )}
                        {(t.status === 'in_transit' || t.status === 'partially_received') && remaining > 0 && (
                          <Button size="small" color="warning" disabled={isBusy}
                            onClick={() => {
                              const note = window.prompt(`Close ${remaining / 1000} kg as discrepancy. Reason (required):`, '')
                              if (note == null) return
                              if (!note.trim()) { setError('A discrepancy reason is required.'); return }
                              void run(t.id, () => supabase.rpc('close_hub_transfer_discrepancy', { _transfer_id: t.id, _note: note.trim() }))
                            }}>
                            Close discrepancy
                          </Button>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
