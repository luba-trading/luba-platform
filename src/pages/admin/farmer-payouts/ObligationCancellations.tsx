import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../auth/AuthProvider'
import { usePrompt } from '../../../components/usePrompt'
import { formatUGX } from '../../../lib/format'

interface Row { id: string; kind: string; farmer_name: string; principal_ugx: number; cancel_requested_by: string | null; cancel_requested_reason: string | null }

/** Open obligations with nothing settled. One admin asks to cancel and another approves. */
export default function ObligationCancellations() {
  const me = useAuth().session?.user.id
  const { ask, promptDialog } = usePrompt()
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => supabase.rpc('list_cancellable_obligations').then(({ data, error: e }) => {
    setRows((data ?? []) as Row[])
    if (e) setError(e.message)
  }), [])
  useEffect(() => { void load() }, [load])

  const act = async (rpc: string, args: Record<string, unknown>) => {
    setError(null)
    const { error: e } = await supabase.rpc(rpc, args)
    if (e) setError(e.message)
    await load()
  }

  const request = async (r: Row) => {
    const v = await ask(`Cancel ${formatUGX(r.principal_ugx)} for ${r.farmer_name}?`, 'Send for approval', [{ name: 'reason', label: 'Reason' }])
    if (v) await act('request_obligation_cancellation', { _obligation_id: r.id, _reason: v.reason })
  }

  if (rows.length === 0 && !error) return null

  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="h6">Cancel an obligation</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {rows.map((r) => (
          <Stack key={r.id} direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ flex: 1 }}>
              {r.farmer_name} · {r.kind === 'consignment_advance' ? 'Consignment advance' : 'Outright credit'} · {formatUGX(r.principal_ugx)}
              {r.cancel_requested_by && ` · Cancellation requested: ${r.cancel_requested_reason}`}
            </Typography>
            {r.cancel_requested_by ? (
              <>
                <Button size="small" variant="contained" color="error" disabled={r.cancel_requested_by === me}
                  onClick={() => void act('review_obligation_cancellation', { _obligation_id: r.id, _approve: true })}>Approve cancellation</Button>
                <Button size="small" onClick={() => void act('review_obligation_cancellation', { _obligation_id: r.id, _approve: false })}>Keep it</Button>
              </>
            ) : (
              <Button size="small" variant="outlined" onClick={() => void request(r)}>Request cancellation</Button>
            )}
          </Stack>
        ))}
      </Stack>
      {promptDialog}
    </Paper>
  )
}
