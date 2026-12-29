import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../auth/AuthProvider'
import { formatUGX } from '../../../lib/format'

interface Row { id: string; farmer_name: string; kind: string; amount_ugx: number; description: string; requested_by: string }

/** Settlement adjustments waiting for a second admin. `version` reloads the list after a new request. */
export default function AdjustmentApprovals({ version }: { version: number }) {
  const me = useAuth().session?.user.id
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => supabase.rpc('list_adjustment_requests').then(({ data, error: e }) => {
    setRows((data ?? []) as Row[])
    if (e) setError(e.message)
  }), [])
  useEffect(() => { void load() }, [load, version])

  const decide = async (id: string, approve: boolean) => {
    setError(null)
    const { error: e } = await supabase.rpc('review_farmer_adjustment', { _request_id: id, _approve: approve })
    if (e) setError(e.message)
    await load()
  }

  if (rows.length === 0 && !error) return null

  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="h6">Adjustments awaiting approval</Typography>
        {error && <Alert severity="error">{error}</Alert>}
        {rows.map((r) => (
          <Stack key={r.id} direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ flex: 1 }}>
              {r.farmer_name} · {r.kind.replaceAll('_', ' ')} · {formatUGX(r.amount_ugx)} · {r.description}
            </Typography>
            <Button size="small" variant="contained" disabled={r.requested_by === me}
              onClick={() => void decide(r.id, true)}>Approve adjustment</Button>
            <Button size="small" color="error" onClick={() => void decide(r.id, false)}>Cancel adjustment</Button>
          </Stack>
        ))}
      </Stack>
    </Paper>
  )
}
