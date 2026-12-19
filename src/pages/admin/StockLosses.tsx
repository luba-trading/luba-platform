import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { usePrompt } from '../../components/usePrompt'
import { dateTime, formatKg } from '../../lib/format'

interface LossRequest {
  id: string; status: string; lot_code: string; hub_name: string; commodity_name: string
  owner_kind: string; owner_id: string | null; state: string; grams: number; reason: string
  requested_by: string; requested_by_name: string | null; requested_at: string
  decided_by_name: string | null; decision_note: string | null
}

const chip: Record<string, 'warning' | 'success' | 'error' | 'default'> = {
  pending: 'warning', approved: 'success', rejected: 'error', cancelled: 'default',
}

async function fetchLosses() {
  const { data, error } = await supabase.rpc('list_stock_loss_requests')
  return { rows: (data ?? []) as LossRequest[], error: error?.message ?? null }
}

/** Stock losses wait here until an admin other than the requester decides them. */
export default function StockLosses() {
  const { session } = useAuth()
  const me = session?.user.id
  const [rows, setRows] = useState<LossRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const { ask, promptDialog } = usePrompt()

  const apply = useCallback((d: Awaited<ReturnType<typeof fetchLosses>>) => {
    setError(d.error)
    setRows(d.rows)
    setLoading(false)
  }, [])
  const load = async () => apply(await fetchLosses())
  useEffect(() => {
    let live = true
    void fetchLosses().then((d) => { if (live) apply(d) })
    return () => { live = false }
  }, [apply])

  const decide = async (r: LossRequest, approve: boolean) => {
    const v = approve
      ? await ask('Approve this loss?', 'Approve and remove stock', [{ name: 'note', label: 'Note (optional)' }])
      : await ask('Reject this loss?', 'Reject', [{ name: 'note', label: 'Reason', required: true }])
    if (!v) return
    const { error: e } = await supabase.rpc('review_stock_loss', { _request_id: r.id, _approve: approve, _note: v.note || null })
    if (e) { setError(e.message); return }
    await load()
  }

  // Your own request is decided by someone else; the only thing you can do with it is withdraw it.
  const withdraw = async (r: LossRequest) => {
    const v = await ask('Cancel this loss request?', 'Cancel request', [])
    if (!v) return
    const { error: e } = await supabase.rpc('cancel_stock_loss_request', { _request_id: r.id })
    if (e) setError(e.message)
    // Reload either way: another admin may have decided it while this was open.
    const d = await fetchLosses()
    setRows(d.rows)
    setLoading(false)
    if (!e) setError(d.error)
  }

  return (
    <Stack spacing={2}>
      <Typography variant="h5">Stock losses</Typography>
      <Typography variant="body2" color="text.secondary">
        A loss removes stock only once an admin other than the requester approves it.
      </Typography>
      {error && <Alert severity="error">{error}</Alert>}
      {loading ? <LinearProgress /> : rows.length === 0 ? (
        <Alert severity="info">No stock loss requests.</Alert>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Lot</TableCell><TableCell>Owner</TableCell><TableCell align="right">Quantity</TableCell>
                <TableCell>Reason</TableCell><TableCell>Requested</TableCell><TableCell>Status</TableCell><TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell>{r.lot_code}<br /><Typography variant="caption" color="text.secondary">{r.commodity_name} · {r.hub_name} · {r.state}</Typography></TableCell>
                  <TableCell>{r.owner_kind}</TableCell>
                  <TableCell align="right">{formatKg(r.grams)}</TableCell>
                  <TableCell>{r.reason}</TableCell>
                  <TableCell>{r.requested_by_name ?? 'Unknown'}<br /><Typography variant="caption" color="text.secondary">{dateTime(r.requested_at)}</Typography></TableCell>
                  <TableCell>
                    <Chip size="small" color={chip[r.status] ?? 'default'} label={r.status} />
                    {r.decision_note && <Typography variant="caption" component="div">{r.decision_note}</Typography>}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {r.status === 'pending' && r.requested_by === me && (
                      <>
                        <Typography variant="caption" color="text.secondary" sx={{ mr: 1 }}>
                          Waiting for another admin
                        </Typography>
                        <Button size="small" onClick={() => void withdraw(r)}>Cancel request</Button>
                      </>
                    )}
                    {r.status === 'pending' && r.requested_by !== me && (
                      <>
                        <Button size="small" variant="contained" onClick={() => void decide(r, true)}>Approve</Button>
                        <Button size="small" color="error" onClick={() => void decide(r, false)}>Reject</Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
      {promptDialog}
    </Stack>
  )
}
