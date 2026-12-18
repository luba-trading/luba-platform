import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, FormControlLabel, List, ListItemButton, ListItemText, Paper, Radio, RadioGroup,
  Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateTime, formatMsisdn, formatUGX } from '../../lib/format'
import type { AdminUser, UnmatchedMomoDeposit } from '../../lib/types'

const RESOLVED_SHOWN = 10

async function loadUnmatched() {
  const { data, error } = await supabase.rpc('list_unmatched_deposits')
  return { error: error?.message ?? null, rows: (data ?? []) as UnmatchedMomoDeposit[] }
}

/**
 * Mobile Money that reached the aggregator but matched no deposit. The money is real and
 * somebody has to place it: credit the investor it belongs to, or park it in suspense
 * until a refund is arranged (resolve_unmatched_deposit).
 */
export default function UnmatchedDeposits() {
  const [rows, setRows] = useState<UnmatchedMomoDeposit[]>([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [placing, setPlacing] = useState<UnmatchedMomoDeposit | null>(null)

  const reload = useCallback(async () => {
    const d = await loadUnmatched()
    setError(d.error)
    setRows(d.rows)
    setLoaded(true)
  }, [])

  useEffect(() => {
    let active = true
    void loadUnmatched().then((d) => {
      if (!active) return
      setError(d.error)
      setRows(d.rows)
      setLoaded(true)
    })
    return () => { active = false }
  }, [])

  const open = rows.filter((r) => r.status === 'open')
  const resolved = rows.filter((r) => r.status === 'resolved').slice(0, RESOLVED_SHOWN)

  return (
    <>
      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Mobile Money not matched</Typography>
        {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
        {open.length === 0 && loaded && !error ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No unmatched payments.</Typography></Paper>
        ) : (
          <Paper>
            {open.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>
                      {formatUGX(r.amount_ugx)} · {r.payer_name || 'Unknown payer'}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {r.payer_number ? formatMsisdn(r.payer_number) : 'No number given'} · {r.provider} {r.provider_reference} · arrived {dateTime(r.arrived_at)}
                    </Typography>
                    <Typography variant="body2">{r.reason}</Typography>
                  </Box>
                  <Box>
                    <Button variant="contained" size="small" onClick={() => setPlacing(r)}>Place</Button>
                  </Box>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {resolved.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recently placed</Typography>
          <Paper>
            {resolved.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {formatUGX(r.amount_ugx)} · {r.payer_name || r.payer_number || r.provider_reference}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {r.resolution_note}{r.resolved_by_name ? ` · ${r.resolved_by_name}` : ''}
                    </Typography>
                  </Box>
                  <Chip size="small" label="Placed" color="success" />
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      {placing && (
        <PlaceDialog deposit={placing} onClose={() => setPlacing(null)}
          onDone={() => { setPlacing(null); void reload() }}
          onStale={() => void reload()} />
      )}
    </>
  )
}

interface DialogProps {
  deposit: UnmatchedMomoDeposit
  onClose: () => void
  onDone: () => void
  /** Someone else placed it first: refresh the queue behind the dialog. */
  onStale: () => void
}

// Mounted only while open so each placement starts with a clean form.
function PlaceDialog({ deposit, onClose, onDone, onStale }: DialogProps) {
  const [mode, setMode] = useState<'credit' | 'suspense'>('credit')
  const [search, setSearch] = useState('')
  const [matches, setMatches] = useState<AdminUser[]>([])
  const [chosen, setChosen] = useState<AdminUser | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Look investors up as the admin types, after a short pause.
  useEffect(() => {
    const q = search.trim()
    if (mode !== 'credit' || q.length < 2) return
    let active = true
    const timer = setTimeout(() => {
      void supabase.rpc('admin_list_users', { _search: q, _limit: 8 }).then(({ data, error: e }) => {
        if (!active) return
        if (e) return setError(e.message)
        setMatches((data ?? []) as AdminUser[])
      })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [search, mode])

  const who = (u: AdminUser) => u.full_name || u.email || 'Unnamed investor'
  const ready = note.trim() !== '' && (mode === 'suspense' || chosen !== null)

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: rpcError } = await supabase.rpc('resolve_unmatched_deposit', {
      _unmatched_id: deposit.id,
      _investor_id: mode === 'credit' ? chosen?.id ?? null : null,
      _note: note.trim(),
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
      <DialogTitle>Place {formatUGX(deposit.amount_ugx)}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            {deposit.payer_name || 'Unknown payer'}
            {deposit.payer_number ? ` · ${formatMsisdn(deposit.payer_number)}` : ''}. {deposit.reason}
          </DialogContentText>
          <RadioGroup value={mode} onChange={(e) => setMode(e.target.value as 'credit' | 'suspense')}>
            <FormControlLabel value="credit" control={<Radio />} label="Credit an investor’s wallet" />
            <FormControlLabel value="suspense" control={<Radio />}
              label="Hold in suspense until it is refunded" />
          </RadioGroup>

          {mode === 'credit' && (
            <Stack spacing={1}>
              <TextField label="Find the investor" value={search}
                onChange={(e) => { setSearch(e.target.value); setChosen(null) }}
                helperText="Search by name, email or phone." />
              {chosen ? (
                <Alert severity="info">
                  Credit {who(chosen)}{chosen.email ? ` (${chosen.email})` : ''}. This cannot be undone.
                </Alert>
              ) : search.trim().length >= 2 && matches.length > 0 && (
                <Paper variant="outlined">
                  <List dense disablePadding>
                    {matches.map((u) => (
                      <ListItemButton key={u.id} onClick={() => setChosen(u)}>
                        <ListItemText primary={who(u)}
                          secondary={[u.email, u.phone].filter(Boolean).join(' · ')} />
                      </ListItemButton>
                    ))}
                  </List>
                </Paper>
              )}
            </Stack>
          )}

          <TextField label={mode === 'credit' ? 'Why this investor' : 'Where it is going'} value={note}
            onChange={(e) => setNote(e.target.value)} multiline minRows={2}
            helperText="Recorded against this payment." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Saving…' : mode === 'credit' ? 'Credit wallet' : 'Hold in suspense'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
