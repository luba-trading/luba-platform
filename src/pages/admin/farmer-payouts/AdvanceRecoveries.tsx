import { useCallback, useEffect, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../auth/AuthProvider'
import { formatUGX } from '../../../lib/format'

interface Advance { id: string; kind: string; status: string; farmer_name: string; hub_name: string; outstanding_ugx: number }
interface Pending { id: string; farmer_name: string; hub_name: string; amount_ugx: number; method: string; reference: string; requested_by: string }

const METHODS: Record<string, string> = { delivery: 'Deducted from deliveries', mobile_money: 'Repaid by mobile money', bank: 'Repaid to the bank' }

/** Consignment advances still owed to Luba. One admin requests a recovery and another approves it. */
export default function AdvanceRecoveries() {
  const me = useAuth().session?.user.id
  const [advances, setAdvances] = useState<Advance[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const [open, setOpen] = useState<Advance | null>(null)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState('delivery')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => Promise.all([
    supabase.rpc('list_farmer_obligations', { _kind: 'consignment_advance', _limit: 500 }),
    supabase.rpc('list_advance_recovery_requests'),
  ]).then(([a, p]) => {
    setAdvances(((a.data ?? []) as Advance[]).filter((x) => x.kind === 'consignment_advance' && (x.status === 'open' || x.status === 'partially_settled')))
    setPending((p.data ?? []) as Pending[])
    const failed = a.error ?? p.error
    if (failed) setError(failed.message)
  }), [])
  useEffect(() => { void load() }, [load])

  const act = async (rpc: string, args: Record<string, unknown>) => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc(rpc, args)
    setBusy(false)
    if (e) { setError(e.message); return }
    setOpen(null)
    await load()
  }

  const start = (a: Advance) => { setOpen(a); setAmount(String(a.outstanding_ugx)); setMethod('delivery'); setReference(''); setError(null) }

  if (advances.length === 0 && pending.length === 0 && !error) return null

  return (
    <Paper sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Typography variant="h6">Advance recovery</Typography>
        {error && !open && <Alert severity="error">{error}</Alert>}
        {pending.map((r) => (
          <Stack key={r.id} direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ flex: 1 }}>
              Awaiting approval: {formatUGX(r.amount_ugx)} · {r.farmer_name} · {METHODS[r.method]} · {r.reference}
            </Typography>
            <Button size="small" variant="contained" disabled={busy || r.requested_by === me}
              onClick={() => void act('review_advance_recovery', { _request_id: r.id, _approve: true })}>Approve recovery</Button>
            <Button size="small" color="error" disabled={busy}
              onClick={() => void act('review_advance_recovery', { _request_id: r.id, _approve: false, _note: 'Cancelled from Farmer payouts' })}>Cancel recovery</Button>
          </Stack>
        ))}
        {advances.map((a) => (
          <Stack key={a.id} direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ flex: 1 }}>{a.farmer_name} · {a.hub_name} · {formatUGX(a.outstanding_ugx)} outstanding</Typography>
            <Button size="small" variant="outlined" onClick={() => start(a)}>Record recovery</Button>
          </Stack>
        ))}
      </Stack>
      {open && (
        <Dialog open onClose={busy ? undefined : () => setOpen(null)} fullWidth maxWidth="sm">
          <DialogTitle>Record recovery from {open.farmer_name}</DialogTitle>
          <DialogContent>
            <Stack spacing={2} sx={{ mt: 1 }}>
              {error && <Alert severity="error">{error}</Alert>}
              <TextField label="Amount (UGX)" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
              <TextField select label="How it was recovered" value={method} onChange={(e) => setMethod(e.target.value)}>
                {Object.entries(METHODS).map(([v, label]) => <MenuItem key={v} value={v}>{label}</MenuItem>)}
              </TextField>
              <TextField label="Reference" value={reference} onChange={(e) => setReference(e.target.value)} />
              <Typography variant="body2" color="text.secondary">A different admin must approve this.</Typography>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(null)} disabled={busy}>Close</Button>
            <Button variant="contained" disabled={busy || !reference.trim() || !(Number(amount) > 0)}
              onClick={() => void act('request_advance_recovery', { _obligation_id: open.id, _amount_ugx: Math.round(Number(amount)), _method: method, _reference: reference.trim() })}>
              Send for approval
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Paper>
  )
}
