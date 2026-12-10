import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatUGX } from '../../lib/format'
import ProofDialog from './ProofDialog'
import type { AdminDepositRequest } from '../../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })
const RECENT_LIMIT = 20

const SELECT =
  'id, amount_ugx, bank_reference, proof_path, status, review_note, created_at, reviewed_at, ' +
  'investor:profiles!investor_id(full_name, email, phone)'

type Decision = { request: AdminDepositRequest; approve: boolean }

async function loadDeposits() {
  const [p, r] = await Promise.all([
    supabase.from('bank_deposit_requests').select(SELECT)
      .eq('status', 'pending').order('created_at', { ascending: true }),
    supabase.from('bank_deposit_requests').select(SELECT)
      .neq('status', 'pending').order('reviewed_at', { ascending: false }).limit(RECENT_LIMIT),
  ])
  return {
    error: (p.error ?? r.error)?.message ?? null,
    pending: (p.data ?? []) as unknown as AdminDepositRequest[],
    recent: (r.data ?? []) as unknown as AdminDepositRequest[],
  }
}

export default function Deposits() {
  const [pending, setPending] = useState<AdminDepositRequest[]>([])
  const [recent, setRecent] = useState<AdminDepositRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<AdminDepositRequest | null>(null)
  const [deciding, setDeciding] = useState<Decision | null>(null)

  const reload = useCallback(async () => {
    const data = await loadDeposits()
    setError(data.error)
    setPending(data.pending)
    setRecent(data.recent)
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      const data = await loadDeposits()
      if (!active) return
      setError(data.error)
      setPending(data.pending)
      setRecent(data.recent)
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [])

  const who = (r: AdminDepositRequest) => r.investor?.full_name || r.investor?.email || 'Unknown investor'

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Deposits to confirm</Typography>
        {pending.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No deposits are waiting.</Typography></Paper>
        ) : (
          <Paper>
            {pending.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>{formatUGX(r.amount_ugx)} · {who(r)}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[r.investor?.email, r.investor?.phone].filter(Boolean).join(' · ')}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Ref {r.bank_reference} · submitted {dateTime.format(new Date(r.created_at))}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Button variant="outlined" size="small" onClick={() => setViewing(r)}>View proof</Button>
                    <Button variant="contained" size="small" onClick={() => setDeciding({ request: r, approve: true })}>
                      Approve
                    </Button>
                    <Button color="error" size="small" onClick={() => setDeciding({ request: r, approve: false })}>
                      Reject
                    </Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {recent.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recently decided</Typography>
          <Paper>
            {recent.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{formatUGX(r.amount_ugx)} · {who(r)}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      Ref {r.bank_reference}
                      {r.reviewed_at ? ` · ${dateTime.format(new Date(r.reviewed_at))}` : ''}
                    </Typography>
                    {r.review_note && <Typography variant="body2" color="text.secondary">{r.review_note}</Typography>}
                  </Box>
                  <Chip size="small" label={r.status === 'approved' ? 'Approved' : 'Rejected'}
                    color={r.status === 'approved' ? 'success' : 'error'} />
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      {viewing && (
        <ProofDialog path={viewing.proof_path}
          title={`${formatUGX(viewing.amount_ugx)} · Ref ${viewing.bank_reference}`}
          onClose={() => setViewing(null)} />
      )}

      {deciding && (
        <DecisionDialog decision={deciding} investor={who(deciding.request)}
          onClose={() => setDeciding(null)}
          onDone={() => { setDeciding(null); void reload() }}
          onStale={() => void reload()} />
      )}
    </Stack>
  )
}

interface DialogProps {
  decision: Decision
  investor: string
  onClose: () => void
  onDone: () => void
  /** The request was already decided elsewhere: refresh the queue behind the dialog. */
  onStale: () => void
}

// Mounted only while open so each decision starts with a clean form.
function DecisionDialog({ decision, investor, onClose, onDone, onStale }: DialogProps) {
  const { request, approve } = decision
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const noteMissing = !approve && note.trim() === ''

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: rpcError } = await supabase.rpc('review_bank_deposit', {
      _request_id: request.id, _approve: approve, _note: note.trim() || null,
    })
    setBusy(false)
    if (rpcError) {
      if (/already/i.test(rpcError.message)) onStale()
      return setError(rpcError.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{approve ? 'Approve this deposit?' : 'Reject this deposit?'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            {approve
              ? `${formatUGX(request.amount_ugx)} will be credited to ${investor}’s wallet. Check the proof shows this exact amount, reference ${request.bank_reference}, in your bank account. This cannot be undone.`
              : `${investor} will see the reason you give, so they know what to fix.`}
          </DialogContentText>
          {!approve && (
            <TextField label="Reason for rejecting" value={note} onChange={(e) => setNote(e.target.value)}
              multiline minRows={2} autoFocus />
          )}
          {approve && (
            <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={approve ? 'primary' : 'error'} onClick={() => void submit()}
          disabled={busy || noteMissing}>
          {busy ? 'Saving…' : approve ? 'Approve and credit' : 'Reject'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
