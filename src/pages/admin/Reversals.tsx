import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { usePrompt } from '../../components/usePrompt'
import { dateTime, formatUGX } from '../../lib/format'

interface Row {
  kind: 'marketplace' | 'buyback'; target_id: string; completed_at: string; parties: string
  gross_ugx: number; fee_ugx: number; fee_refunded_ugx: number; reversed: boolean
  request_id: string | null; request_kind: string | null; request_amount_ugx: number | null
  request_reason: string | null; requested_by: string | null
}

/** Fee refunds and marketplace trade reversals. One admin requests and another approves. */
export default function Reversals() {
  const me = useAuth().session?.user.id
  const { ask, promptDialog } = usePrompt()
  const [rows, setRows] = useState<Row[]>([])
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => supabase.rpc('list_reversible_transactions').then(({ data, error: e }) => {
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

  const refund = async (r: Row) => {
    const left = r.fee_ugx - r.fee_refunded_ugx
    const v = await ask('Refund fee', 'Send for approval', [
      { name: 'amount', label: `Amount (UGX, up to ${left})`, initial: String(left) },
      { name: 'reason', label: 'Reason' },
    ])
    if (v) await act('request_reversal', {
      _kind: `${r.kind}_fee`, _target_id: r.target_id, _reason: v.reason, _amount_ugx: Math.round(Number(v.amount)),
    })
  }

  const reverse = async (r: Row) => {
    const v = await ask('Reverse this whole trade?', 'Send for approval', [{ name: 'reason', label: 'Reason' }])
    if (v) await act('request_reversal', { _kind: 'marketplace_trade', _target_id: r.target_id, _reason: v.reason })
  }

  return (
    <Stack spacing={2}>
      <div>
        <Typography variant="h3" component="h2">Refunds and reversals</Typography>
        <Typography variant="body2" color="text.secondary">
          Completed marketplace trades and buy-backs. A different admin approves each request.
        </Typography>
      </div>
      {error && <Alert severity="error">{error}</Alert>}
      {rows.length === 0 && !error && <Paper sx={{ p: 3 }}><Typography color="text.secondary">Nothing to show.</Typography></Paper>}
      {rows.map((r) => (
        <Paper key={r.target_id} sx={{ p: 2 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ flex: 1 }}>
              {dateTime(r.completed_at)} · {r.kind === 'marketplace' ? 'Marketplace' : 'Buy-back'} · {r.parties} ·{' '}
              {formatUGX(r.gross_ugx)} · fee {formatUGX(r.fee_ugx)}
              {r.fee_refunded_ugx > 0 && ` · ${formatUGX(r.fee_refunded_ugx)} refunded`}
              {r.reversed && ' · Reversed'}
              {r.request_id && ` · Waiting: ${r.request_kind === 'marketplace_trade' ? 'reverse trade' : `refund ${formatUGX(r.request_amount_ugx ?? 0)}`} (${r.request_reason})`}
            </Typography>
            {r.request_id ? (
              <>
                <Button size="small" variant="contained" disabled={r.requested_by === me}
                  onClick={() => void act('review_reversal', { _request_id: r.request_id, _approve: true })}>Approve</Button>
                <Button size="small" onClick={() => void act('review_reversal', { _request_id: r.request_id, _approve: false })}>Cancel request</Button>
              </>
            ) : !r.reversed && (
              <>
                {r.fee_ugx > r.fee_refunded_ugx && <Button size="small" variant="outlined" onClick={() => void refund(r)}>Refund fee</Button>}
                {r.kind === 'marketplace' && <Button size="small" color="error" onClick={() => void reverse(r)}>Reverse trade</Button>}
              </>
            )}
          </Stack>
        </Paper>
      ))}
      {promptDialog}
    </Stack>
  )
}
