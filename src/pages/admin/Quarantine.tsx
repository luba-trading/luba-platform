import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider,
  LinearProgress, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { dateTime, formatKg, parseKgToGrams } from '../../lib/format'
import type {
  QuarantinedLot, QuarantineDecision, RejectedStock, RejectedDispositionRecord, RejectedDisposition,
} from '../../lib/types'

const DISPOSITION_LABEL: Record<RejectedDisposition, string> = {
  returned_to_farmer: 'Returned to farmer',
  held_pending_dispute: 'Held pending dispute',
  disposed: 'Disposed of',
  salvage_sold: 'Sold as lower-grade',
}


async function loadQueue() {
  const [q, h, c, d, rs, rd] = await Promise.all([
    supabase.rpc('list_quarantined_lots'),
    supabase.from('hubs').select('id, name'),
    supabase.from('commodities').select('id, name'),
    supabase.rpc('list_quarantine_decisions', { _limit: 50 }),
    supabase.rpc('list_rejected_stock'),
    supabase.rpc('list_rejected_dispositions', { _limit: 50 }),
  ])
  return {
    error: (q.error ?? h.error ?? c.error ?? d.error ?? rs.error ?? rd.error)?.message ?? null,
    lots: (q.data ?? []) as QuarantinedLot[],
    decisions: (d.data ?? []) as QuarantineDecision[],
    rejected: (rs.data ?? []) as RejectedStock[],
    outcomes: (rd.data ?? []) as RejectedDispositionRecord[],
    names: new Map([...(h.data ?? []), ...(c.data ?? [])].map((x) => [x.id as string, x.name as string])),
  }
}

export default function Quarantine() {
  const { session } = useAuth()
  const me = session?.user.id
  const [lots, setLots] = useState<QuarantinedLot[]>([])
  const [decisions, setDecisions] = useState<QuarantineDecision[]>([])
  const [rejected, setRejected] = useState<RejectedStock[]>([])
  const [outcomes, setOutcomes] = useState<RejectedDispositionRecord[]>([])
  const [recording, setRecording] = useState<RejectedStock | null>(null)
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [deciding, setDeciding] = useState<QuarantinedLot | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadQueue>>) => {
    setError(d.error)
    setLots(d.lots)
    setDecisions(d.decisions)
    setRejected(d.rejected)
    setOutcomes(d.outcomes)
    setNames(d.names)
    setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadQueue()), [])

  useEffect(() => {
    let active = true
    void loadQueue().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [])

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Quarantined stock</Typography>
        {lots.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">Nothing is in quarantine.</Typography></Paper>
        ) : (
          <Paper>
            {lots.map((l, i) => {
              const own = l.received_by === me
              return (
                <Box key={l.id}>
                  {i > 0 && <Divider />}
                  <Stack spacing={1} sx={{ p: 2 }}>
                    <Box>
                      <Typography sx={{ fontWeight: 600 }}>
                        {formatKg(l.quarantined_grams)} {names.get(l.commodity_id)} · {names.get(l.hub_id)}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {l.lot_code} · received {dateTime(l.received_at)}
                        {l.received_by_name ? ` by ${l.received_by_name}` : ''}
                      </Typography>
                      {(l.farmer_name || l.quality_grade || l.reference || l.arrangement === 'consignment') && (
                        <Typography variant="body2" color="text.secondary">
                          {[l.arrangement === 'consignment' && 'Consignment', l.farmer_name && `Farmer: ${l.farmer_name}`,
                            l.quality_grade && `Grade ${l.quality_grade}`, l.reference && `Ref ${l.reference}`]
                            .filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </Box>
                    <Box>
                      <Button variant="contained" size="small" disabled={own} onClick={() => setDeciding(l)}>
                        {own ? 'You received this lot' : 'Decide'}
                      </Button>
                    </Box>
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>
      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recent decisions</Typography>
        {decisions.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No quarantine decisions have been made yet.</Typography></Paper>
        ) : (
          <Paper>
            {decisions.map((d, i) => (
              <Box key={`${d.lot_id}-${d.decided_at}-${i}`}>
                {i > 0 && <Divider />}
                <Stack spacing={0.5} sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>
                      {formatKg(d.grams)} {names.get(d.commodity_id)} · {names.get(d.hub_id)}
                    </Typography>
                    <Chip size="small" color={d.decision === 'rejected' ? 'error' : 'success'}
                      label={d.decision === 'rejected' ? 'Rejected' : 'Released'} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {d.lot_code} · {dateTime(d.decided_at)}{d.decided_by_name ? ` by ${d.decided_by_name}` : ''}
                    {d.farmer_name ? ` · Farmer: ${d.farmer_name}` : ''}
                  </Typography>
                  {d.note && <Typography variant="body2">Reason: {d.note}</Typography>}
                  {d.decision === 'rejected' && (
                    <Typography variant="body2" color="text.secondary">
                      Rejected stock has left the hub’s records; its return or disposal is arranged separately.
                    </Typography>
                  )}
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>
      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Rejected stock awaiting an outcome</Typography>
        {rejected.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">Every rejected quantity has an outcome recorded.</Typography></Paper>
        ) : (
          <Paper>
            {rejected.map((r, i) => (
              <Box key={r.lot_id}>
                {i > 0 && <Divider />}
                <Stack spacing={0.5} sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>
                      {formatKg(r.outstanding_grams)} {names.get(r.commodity_id)} · {names.get(r.hub_id)}
                    </Typography>
                    {r.is_held && <Chip size="small" color="warning" label="Held pending dispute" />}
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {r.lot_code} · rejected {dateTime(r.rejected_at)}
                    {r.farmer_name ? ` · Farmer: ${r.farmer_name}` : ''}
                    {r.arrangement === 'consignment' ? ' · Consignment' : ''}
                    {r.dispositioned_grams > 0 ? ` · ${formatKg(r.dispositioned_grams)} of ${formatKg(r.rejected_grams)} already settled` : ''}
                  </Typography>
                  <Box>
                    <Button variant="outlined" size="small" onClick={() => setRecording(r)}>Record outcome</Button>
                  </Box>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>
      {outcomes.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Outcomes recorded</Typography>
          <Paper>
            {outcomes.map((o, i) => (
              <Box key={o.id}>
                {i > 0 && <Divider />}
                <Stack spacing={0.5} sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>
                      {formatKg(o.grams)} {names.get(o.commodity_id)} · {names.get(o.hub_id)}
                    </Typography>
                    <Chip size="small" label={DISPOSITION_LABEL[o.disposition]} />
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {o.lot_code} · {dateTime(o.recorded_at)}{o.recorded_by_name ? ` by ${o.recorded_by_name}` : ''}
                    {o.farmer_name ? ` · Farmer: ${o.farmer_name}` : ''}
                  </Typography>
                  <Typography variant="body2">{o.note}</Typography>
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}
      {recording && (
        <OutcomeDialog stock={recording} onClose={() => setRecording(null)}
          onDone={() => { setRecording(null); void reload() }} />
      )}
      {deciding && (
        <DecideDialog lot={deciding} onClose={() => setDeciding(null)}
          onDone={() => { setDeciding(null); void reload() }} onStale={() => void reload()} />
      )}
    </Stack>
  )
}

interface DialogProps { lot: QuarantinedLot; onClose: () => void; onDone: () => void; onStale: () => void }

// Mounted only while open so each decision gets a fresh request id.
function DecideDialog({ lot, onClose, onDone, onStale }: DialogProps) {
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [release, setRelease] = useState(true)
  const [kg, setKg] = useState(String(lot.quarantined_grams / 1000))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const grams = parseKgToGrams(kg)
  const tooMuch = grams !== null && grams > lot.quarantined_grams
  const ready = grams !== null && grams > 0 && !tooMuch && note.trim() !== ''

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('resolve_quarantine', {
      _client_request_id: clientRequestId, _lot_id: lot.id, _grams: grams, _release: release, _note: note.trim(),
    })
    setBusy(false)
    if (e) {
      if (/quarantined/i.test(e.message)) onStale()
      return setError(e.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Quarantine decision · {lot.lot_code}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <ToggleButtonGroup exclusive fullWidth color="primary" value={release ? 'release' : 'reject'}
            onChange={(_, v: string | null) => v && setRelease(v === 'release')}>
            <ToggleButton value="release">Release to stock</ToggleButton>
            <ToggleButton value="reject">Reject</ToggleButton>
          </ToggleButtonGroup>
          <DialogContentText>
            {release
              ? `Released stock becomes ${lot.arrangement === 'consignment' ? 'the farmer’s available consignment' : 'available for investors to buy'}.`
              : 'Rejected stock leaves the hub’s records. Arrange its return or disposal separately.'}
            {' '}This cannot be undone.
          </DialogContentText>
          <TextField label="Quantity (kg)" value={kg} onChange={(e) => setKg(e.target.value)} inputMode="decimal"
            error={grams === null || tooMuch}
            helperText={tooMuch ? `Only ${formatKg(lot.quarantined_grams)} is quarantined.` : `Up to ${formatKg(lot.quarantined_grams)}.`} />
          <TextField label="Reason (test result, inspection notes)" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={release ? 'primary' : 'error'} onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Saving…' : release ? 'Release' : 'Reject'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

// Mounted only while open so each outcome gets a fresh request id.
function OutcomeDialog({ stock, onClose, onDone }: { stock: RejectedStock; onClose: () => void; onDone: () => void }) {
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [disposition, setDisposition] = useState<RejectedDisposition>('returned_to_farmer')
  const [kg, setKg] = useState(String(stock.outstanding_grams / 1000))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const grams = parseKgToGrams(kg)
  const tooMuch = grams !== null && grams > stock.outstanding_grams
  const ready = grams !== null && grams > 0 && !tooMuch && note.trim() !== ''
  const farmerBears = stock.arrangement === 'consignment'

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('record_rejected_disposition', {
      _client_request_id: clientRequestId, _lot_id: stock.lot_id, _disposition: disposition,
      _grams: grams, _note: note.trim(),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Rejected stock outcome · {stock.lot_code}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <ToggleButtonGroup exclusive fullWidth orientation="vertical" color="primary" value={disposition}
            onChange={(_, v: RejectedDisposition | null) => v && setDisposition(v)}>
            {(Object.keys(DISPOSITION_LABEL) as RejectedDisposition[]).map((k) => (
              <ToggleButton key={k} value={k}>{DISPOSITION_LABEL[k]}</ToggleButton>
            ))}
          </ToggleButtonGroup>
          <DialogContentText>
            {disposition === 'held_pending_dispute'
              ? 'Marks the stock as under dispute. It stays on this list until an outcome is recorded.'
              : 'This is the final outcome for the quantity below and cannot be undone.'}
            {farmerBears && disposition !== 'returned_to_farmer' && disposition !== 'held_pending_dispute'
              ? ' This is consignment stock, so any loss is the farmer’s. Nothing is posted to the farmer’s balance.'
              : ''}
          </DialogContentText>
          <TextField label="Quantity (kg)" value={kg} onChange={(e) => setKg(e.target.value)} inputMode="decimal"
            error={grams === null || tooMuch}
            helperText={tooMuch ? `Only ${formatKg(stock.outstanding_grams)} is without an outcome.` : `Up to ${formatKg(stock.outstanding_grams)}.`} />
          <TextField label="Note (who collected it, how it was disposed of, the buyer, the dispute)" value={note}
            onChange={(e) => setNote(e.target.value)} multiline minRows={2} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>{busy ? 'Saving…' : 'Record outcome'}</Button>
      </DialogActions>
    </Dialog>
  )
}
