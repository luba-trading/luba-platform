import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, Stack, TextField, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'

type Hub = { id: string; name: string; is_active: boolean }
type Request = { id: string; reason: string; requester: string; can_review: boolean; can_cancel: boolean }
type Blocker = { blocker: string; count: number }

/** Checks are advisory in the dialog; the database checks again atomically on approval. */
export default function HubClosure({ hub, onChanged }: { hub: Hub; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [request, setRequest] = useState<Request | null>(null)
  const [blockers, setBlockers] = useState<Blocker[]>([])
  const [reason, setReason] = useState('')
  const [loaded, setLoaded] = useState(false)

  const refresh = async () => {
    setBusy(true); setError(null); setLoaded(false)
    try {
      const [r, b] = await Promise.all([
        supabase.rpc('list_hub_deactivation_requests', { _hub_id: hub.id }),
        supabase.rpc('hub_deactivation_blockers', { _hub_id: hub.id }),
      ])
      if (r.error || b.error) { setError((r.error ?? b.error)?.message ?? 'Unable to check this hub'); return }
      setRequest(((r.data ?? []) as Request[])[0] ?? null)
      setBlockers((b.data ?? []) as Blocker[])
      setLoaded(true)
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to check this hub') }
    finally { setBusy(false) }
  }
  const show = () => { setReason(''); setError(null); setRequest(null); setBlockers([]); setLoaded(false); setOpen(true); if (hub.is_active) void refresh() }
  const act = async (name: string, args: Record<string, unknown>) => {
    setBusy(true); setError(null)
    try {
      const { error: e } = await supabase.rpc(name, args)
      if (e) { setError(e.message); return }
      setOpen(false); onChanged()
    } catch (e) { setError(e instanceof Error ? e.message : 'The operation failed') }
    finally { setBusy(false) }
  }
  return <>
    <Button onClick={show} aria-label={`${hub.is_active ? 'Manage closure for' : 'Reactivate'} ${hub.name}`} color={hub.is_active ? 'warning' : 'primary'}>
      {hub.is_active ? 'Manage closure' : 'Reactivate'}
    </Button>
    <Dialog open={open} onClose={() => { if (!busy) setOpen(false) }} fullWidth maxWidth="sm">
      <DialogTitle>{hub.is_active ? `Close ${hub.name}` : `Reactivate ${hub.name}?`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {busy && <LinearProgress />}
          {error && <Alert severity="error">{error}</Alert>}
          {!hub.is_active ? <Typography>Reactivate this hub so it can be selected for operations again.</Typography> : <>
            <Typography>Closure requires a request and approval by a different admin. It is blocked until all listed work and balances are resolved. Any non-zero balance for a farmer registered at or who delivered to this hub blocks closure, even if it arose at another hub.</Typography>
            {loaded && blockers.length === 0 && <Alert severity="success">No blockers found. The database checks again when the request is approved.</Alert>}
            {loaded && blockers.length > 0 && <Alert severity="warning"><Typography sx={{ fontWeight: 600 }}>Resolve before approval:</Typography>
              {blockers.map((b) => <Typography key={b.blocker} variant="body2">{b.blocker}: {b.count}</Typography>)}</Alert>}
            {request && <Alert severity="info">Requested by {request.requester}: {request.reason}{request.can_cancel ? ' — waiting for another admin.' : ''}</Alert>}
            {loaded && (!request || request.can_review) && <TextField label={request ? 'Reason for rejection' : 'Reason for closure'} value={reason} onChange={(e) => setReason(e.target.value)} multiline helperText={request ? 'Required only when rejecting.' : 'Required to submit a request.'} />}
          </>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setOpen(false)}>Close</Button>
        {!hub.is_active && <Button disabled={busy} variant="contained" onClick={() => void act('reactivate_hub', { _hub_id: hub.id })}>Reactivate hub</Button>}
        {hub.is_active && error && !loaded && <Button disabled={busy} onClick={() => void refresh()}>Retry</Button>}
        {hub.is_active && loaded && !request && <Button disabled={busy || !reason.trim()} variant="contained" onClick={() => void act('request_hub_deactivation', { _hub_id: hub.id, _reason: reason.trim() })}>Request closure</Button>}
        {hub.is_active && request?.can_cancel && <Button disabled={busy} color="warning" onClick={() => void act('cancel_hub_deactivation', { _request_id: request.id })}>Cancel request</Button>}
        {hub.is_active && request?.can_review && <>
          <Button disabled={busy || !reason.trim()} color="error" onClick={() => void act('review_hub_deactivation', { _request_id: request.id, _approve: false, _note: reason.trim() })}>Reject</Button>
          <Button disabled={busy || !loaded || blockers.length > 0} variant="contained" color="warning" onClick={() => void act('review_hub_deactivation', { _request_id: request.id, _approve: true, _note: null })}>Approve and deactivate</Button>
        </>}
      </DialogActions>
    </Dialog>
  </>
}
