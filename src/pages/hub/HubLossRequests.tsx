import { useCallback, useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, Divider, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'
import { usePrompt } from '../../components/usePrompt'
import { dateTime, formatKg } from '../../lib/format'

interface MyLossRequest {
  id: string
  hub_id: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  lot_code: string
  commodity_name: string
  state: string
  grams: number
  reason: string
  requested_at: string
  decided_by_name: string | null
  decided_at: string | null
  decision_note: string | null
}

const chip: Record<MyLossRequest['status'], 'warning' | 'success' | 'error' | 'default'> = {
  pending: 'warning', approved: 'success', rejected: 'error', cancelled: 'default',
}
const label: Record<MyLossRequest['status'], string> = {
  pending: 'Waiting for an admin', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled',
}

// Pending ones first (the function sorts them so), then the latest few decided ones.
const SHOWN = 8

async function loadMine() {
  const { data, error } = await supabase.rpc('list_my_stock_loss_requests')
  return { error: error?.message ?? null, rows: (data ?? []) as MyLossRequest[] }
}

interface Props {
  hubId: string
  /** Changes when a loss was just requested, so the list reloads. */
  version: number
}

/**
 * The loss requests the signed-in person made at this hub. A request waits for an admin other
 * than the requester, so this is where the requester finds out what happened to it, and where a
 * request made by mistake is withdrawn while it is still pending.
 */
export default function HubLossRequests({ hubId, version }: Props) {
  const [rows, setRows] = useState<MyLossRequest[]>([])
  const [error, setError] = useState<string | null>(null)
  const { ask, promptDialog } = usePrompt()

  const apply = useCallback((d: Awaited<ReturnType<typeof loadMine>>) => {
    setError(d.error)
    setRows(d.rows)
  }, [])

  useEffect(() => {
    let active = true
    void loadMine().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [version, apply])

  const cancel = async (r: MyLossRequest) => {
    const ok = await ask('Cancel this loss request?',
      'Cancel request', [])
    if (!ok) return
    const { error: e } = await supabase.rpc('cancel_stock_loss_request', { _request_id: r.id })
    // Reload either way: an admin may have decided it while this was open.
    const d = await loadMine()
    setRows(d.rows)
    setError(e?.message ?? d.error)
  }

  const mine = rows.filter((r) => r.hub_id === hubId).slice(0, SHOWN)
  if (mine.length === 0 && !error) return null

  return (
    <section>
      <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Your loss requests</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Stock is removed only once an admin other than you approves the request. You can cancel one
        while it is waiting.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
      <Paper>
        {mine.map((r, i) => (
          <Box key={r.id}>
            {i > 0 && <Divider />}
            <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'flex-start' }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600 }}>
                  {formatKg(r.grams)} · {r.lot_code} · {r.commodity_name}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {r.state} · requested {dateTime(r.requested_at)}
                </Typography>
                <Typography variant="body2">{r.reason}</Typography>
                {r.status === 'rejected' && (
                  <Typography variant="body2" color="error">
                    Rejected{r.decided_by_name ? ` by ${r.decided_by_name}` : ''}
                    {r.decision_note ? `: ${r.decision_note}` : ''}
                  </Typography>
                )}
                {r.status === 'approved' && r.decision_note && (
                  <Typography variant="body2" color="text.secondary">{r.decision_note}</Typography>
                )}
                {r.status === 'pending' && (
                  <Button size="small" sx={{ ml: -1 }} onClick={() => void cancel(r)}>Cancel request</Button>
                )}
              </Box>
              <Chip size="small" label={label[r.status]} color={chip[r.status]} />
            </Stack>
          </Box>
        ))}
      </Paper>
      {promptDialog}
    </section>
  )
}
