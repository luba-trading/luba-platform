import { usePrompt } from '../../components/usePrompt'
import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatKg } from '../../lib/format'
import type { Hub } from '../../lib/types'

type StocktakeStatus = 'draft' | 'submitted' | 'approved' | 'cancelled'

interface StocktakeSession {
  id: string
  hub_id: string
  hub_name: string
  commodity_id: string | null
  commodity_name: string | null
  status: StocktakeStatus
  note: string | null
  created_by_name: string | null
  created_at: string
  submitted_by_name: string | null
  submitted_at: string | null
  approved_by_name: string | null
  approved_at: string | null
  line_count: number
  variance_line_count: number
  total_abs_variance_grams: number
}

interface StocktakeLine {
  id: string
  lot_code: string
  commodity_name: string
  owner_kind: string
  owner_label: string
  state: string
  system_grams: number
  counted_grams: number | null
  variance_grams: number | null
  disposition: string | null
  note: string | null
}

const DISPOSITIONS = [
  { value: 'count_error', label: 'Count error' },
  { value: 'measurement_error', label: 'Measurement error' },
  { value: 'spillage', label: 'Spillage' },
  { value: 'damage', label: 'Damage' },
  { value: 'theft', label: 'Theft / missing' },
  { value: 'expired', label: 'Expired / spoiled' },
  { value: 'found_stock', label: 'Found stock' },
  { value: 'other', label: 'Other' },
] as const

export default function StocktakePanel({ hub, isAdmin }: { hub: Hub; isAdmin: boolean }) {
  const [sessions, setSessions] = useState<StocktakeSession[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [openSession, setOpenSession] = useState<StocktakeSession | null>(null)

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('list_stocktake_sessions', { _hub_id: hub.id, _limit: 50 })
    setError(e?.message ?? null)
    setSessions((data ?? []) as StocktakeSession[])
    setLoading(false)
  }, [hub.id])

  useEffect(() => {
    let active = true
    void supabase.rpc('list_stocktake_sessions', { _hub_id: hub.id, _limit: 50 }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setSessions((data ?? []) as StocktakeSession[])
      setLoading(false)
    })
    return () => { active = false }
  }, [hub.id])

  return (
    <section>
      <Stack direction="row" sx={{ alignItems: 'flex-start', mb: 1.5, gap: 2, flexWrap: 'wrap' }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Stocktake / reconciliation</Typography>
          <Typography variant="body2" color="text.secondary">
            Count physical stock, compare to system balances, and post audited adjustments on approval.
          </Typography>
        </Box>
        <Button variant="outlined" onClick={() => setCreating(true)}>New stocktake</Button>
      </Stack>
      {loading && <LinearProgress />}
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
      {sessions.length === 0 && !loading ? (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No stocktake sessions for this hub yet.</Typography></Paper>
      ) : (
        <Paper>
          {sessions.map((s, i) => (
            <Box key={s.id}>
              {i > 0 && <Divider />}
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 2, alignItems: { sm: 'center' } }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {s.commodity_name ?? 'All commodities'} · {s.hub_name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {new Date(s.created_at).toLocaleString()} {s.created_by_name ? `· by ${s.created_by_name}` : ''}
                    {s.line_count ? ` · ${s.line_count} lines` : ''}
                    {s.variance_line_count ? ` · ${s.variance_line_count} variance(s)` : ''}
                    {s.total_abs_variance_grams ? ` · abs variance ${formatKg(s.total_abs_variance_grams)}` : ''}
                  </Typography>
                  {s.note && <Typography variant="body2" color="text.secondary">Note: {s.note}</Typography>}
                </Box>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                  <Chip size="small" label={s.status} color={s.status === 'approved' ? 'success' : s.status === 'submitted' ? 'warning' : s.status === 'cancelled' ? 'default' : 'info'} />
                  <Button size="small" onClick={() => setOpenSession(s)}>Open</Button>
                </Stack>
              </Stack>
            </Box>
          ))}
        </Paper>
      )}

      {creating && (
        <CreateStocktakeDialog
          hub={hub}
          onClose={() => setCreating(false)}
          onDone={() => { setCreating(false); void load() }}
        />
      )}
      {openSession && (
        <StocktakeSessionDialog
          session={openSession}
          isAdmin={isAdmin}
          onClose={() => { setOpenSession(null); void load() }}
        />
      )}
    </section>
  )
}

function CreateStocktakeDialog({ hub, onClose, onDone }: { hub: Hub; onClose: () => void; onDone: () => void }) {
  const [commodities, setCommodities] = useState<{ id: string; name: string }[]>([])
  const [commodityId, setCommodityId] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void supabase.from('commodities').select('id,name').eq('is_active', true).order('name').then(({ data }) => {
      if (!active) return
      setCommodities((data ?? []) as { id: string; name: string }[])
    })
    return () => { active = false }
  }, [])

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('create_stocktake_session', {
      _hub_id: hub.id,
      _commodity_id: commodityId || null,
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>New stocktake · {hub.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="Commodity (optional)" value={commodityId} onChange={(e) => setCommodityId(e.target.value)} fullWidth>
            <MenuItem value="">All commodities</MenuItem>
            {commodities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
          <Alert severity="info">This snapshots current system balances (available/reserved/quarantined) for counting. In-transit stock is excluded.</Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy}>{busy ? 'Creating…' : 'Create stocktake'}</Button>
      </DialogActions>
    </Dialog>
  )
}

function StocktakeSessionDialog({ session, isAdmin, onClose }: { session: StocktakeSession; isAdmin: boolean; onClose: () => void }) {
  const { ask, promptDialog } = usePrompt()
  const [lines, setLines] = useState<StocktakeLine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [dispDraft, setDispDraft] = useState<Record<string, string>>({})
  const [status, setStatus] = useState<StocktakeStatus>(session.status)

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc('list_stocktake_lines', { _session_id: session.id })
    setError(e?.message ?? null)
    const rows = (data ?? []) as StocktakeLine[]
    setLines(rows)
    setDraft((prev) => {
      const next = { ...prev }
      for (const r of rows) if (next[r.id] === undefined && r.counted_grams !== null) next[r.id] = String(r.counted_grams)
      return next
    })
    setDispDraft((prev) => {
      const next = { ...prev }
      for (const r of rows) if (next[r.id] === undefined && r.disposition) next[r.id] = r.disposition
      return next
    })
    setLoading(false)
  }, [session.id])

  useEffect(() => {
    let active = true
    void supabase.rpc('list_stocktake_lines', { _session_id: session.id }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      const rows = (data ?? []) as StocktakeLine[]
      setLines(rows)
      setDraft((prev) => {
        const next = { ...prev }
        for (const row of rows) if (next[row.id] === undefined && row.counted_grams !== null) next[row.id] = String(row.counted_grams)
        return next
      })
      setDispDraft((prev) => {
        const next = { ...prev }
        for (const row of rows) if (next[row.id] === undefined && row.disposition) next[row.id] = row.disposition
        return next
      })
      setLoading(false)
    })
    return () => { active = false }
  }, [session.id])

  const saveCount = async (line: StocktakeLine) => {
    const raw = draft[line.id]
    const val = Number(raw)
    if (raw === undefined || raw === '' || !Number.isFinite(val) || val < 0) { setError('Enter a valid counted quantity (grams).'); return }
    const counted = Math.round(val)
    const disp = dispDraft[line.id] ?? ''
    if (counted !== line.system_grams && !disp) { setError('Select a disposition reason for this variance before saving.'); return }
    setBusy(line.id); setError(null)
    const { error: e } = await supabase.rpc('record_stocktake_count', {
      _line_id: line.id,
      _counted_grams: counted,
      _note: null,
      _disposition: counted !== line.system_grams ? disp : null,
    })
    setBusy(null)
    if (e) { setError(e.message); return }
    if (counted === line.system_grams) setDispDraft((d) => { const n = { ...d }; delete n[line.id]; return n })
    await load()
  }

  const run = async (label: string, nextStatus: StocktakeStatus, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(label); setError(null)
    const { error: e } = await fn()
    setBusy(null)
    if (e) { setError(e.message); return }
    setStatus(nextStatus)
    await load()
  }

  const submitSession = () => void run('submit', 'submitted', () => supabase.rpc('submit_stocktake_session', { _session_id: session.id }))
  const approveSession = async () => {
    const v = await ask('Approve this stocktake?', 'Approve', [{ name: 'note', label: 'Approval note (optional)' }])
    if (!v) return
    const note = v.note
    void run('approve', 'approved', () => supabase.rpc('approve_stocktake_session', { _session_id: session.id, _note: note || null }))
  }
  const cancelSession = async () => {
    const v = await ask('Cancel this stocktake?', 'Cancel stocktake', [{ name: 'reason', label: 'Reason for cancelling', required: true }])
    if (!v) return
    const reason = v.reason
    void run('cancel', 'cancelled', () => supabase.rpc('cancel_stocktake_session', { _session_id: session.id, _reason: reason }))
  }

  const canCount = status === 'draft'
  const canSubmit = status === 'draft'
  const canApprove = isAdmin && status === 'submitted'
  const canCancel = isAdmin && (status === 'draft' || status === 'submitted')

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="lg">
      <DialogTitle>Stocktake · {session.commodity_name ?? 'All commodities'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {loading && <LinearProgress />}
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }} useFlexGap>
            <Chip size="small" label={status} color={status === 'approved' ? 'success' : status === 'submitted' ? 'warning' : 'default'} />
            <Typography variant="body2" color="text.secondary">
              {lines.length} line(s) · {lines.filter(l => l.counted_grams !== null).length} counted · {lines.filter(l => l.counted_grams !== null && l.counted_grams !== l.system_grams).length} variance(s)
            </Typography>
          </Stack>
          {lines.length === 0 && !loading ? (
            <Alert severity="info">No stock balances found for this stocktake snapshot.</Alert>
          ) : (
            <Paper variant="outlined">
              {lines.map((l, i) => {
                const v = l.counted_grams === null ? null : l.counted_grams - l.system_grams
                const draftVal = draft[l.id]
                const draftCount = draftVal !== undefined && draftVal !== '' && Number.isFinite(Number(draftVal)) ? Math.round(Number(draftVal)) : null
                const draftVariance = draftCount === null ? v : draftCount - l.system_grams
                const needsDisposition = draftVariance !== null && draftVariance !== 0
                const dispLabel = DISPOSITIONS.find((d) => d.value === (l.disposition ?? dispDraft[l.id]))?.label ?? l.disposition ?? null
                return (
                  <Box key={l.id}>
                    {i > 0 && <Divider />}
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 1.5, alignItems: { md: 'flex-start' } }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.lot_code} · {l.commodity_name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {l.owner_label} · {l.state} · system {formatKg(l.system_grams)}
                          {v !== null && v !== 0 ? ` · variance ${v > 0 ? '+' : ''}${formatKg(v)}` : v === 0 ? ' · matched' : ''}
                        </Typography>
                        {l.disposition && !canCount && (
                          <Typography variant="caption" sx={{ display: 'block' }} color="text.secondary">Disposition: {dispLabel}</Typography>
                        )}
                      </Box>
                      <Stack spacing={1} sx={{ minWidth: { md: 360 } }}>
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                          <TextField
                            size="small"
                            label="Counted (g)"
                            value={draft[l.id] ?? ''}
                            onChange={(e) => setDraft((d) => ({ ...d, [l.id]: e.target.value }))}
                            disabled={!canCount || busy === l.id}
                            sx={{ width: 140 }}
                          />
                          {canCount && (
                            <Button size="small" variant="outlined" disabled={busy === l.id} onClick={() => void saveCount(l)}>
                              {busy === l.id ? 'Saving…' : 'Save'}
                            </Button>
                          )}
                        </Stack>
                        {canCount && needsDisposition && (
                          <TextField
                            select
                            size="small"
                            label="Disposition reason"
                            value={dispDraft[l.id] ?? ''}
                            onChange={(e) => setDispDraft((d) => ({ ...d, [l.id]: e.target.value }))}
                            disabled={busy === l.id}
                            error={!dispDraft[l.id]}
                            helperText={!dispDraft[l.id] ? 'Required when count differs from system' : ' '}
                          >
                            <MenuItem value="">Select reason…</MenuItem>
                            {DISPOSITIONS.map((d) => <MenuItem key={d.value} value={d.value}>{d.label}</MenuItem>)}
                          </TextField>
                        )}
                        {canCount && !needsDisposition && draftCount !== null && draftCount === l.system_grams && (
                          <Typography variant="caption" color="success.main">Matches system</Typography>
                        )}
                      </Stack>
                    </Stack>
                  </Box>
                )
              })}
            </Paper>
          )}
          {status === 'submitted' && <Alert severity="warning">Submitted — waiting for admin approval. Approval posts audited stock movements for variances (storage loss or count adjustment, based on disposition).</Alert>}
          {status === 'approved' && <Alert severity="success">Approved. Audited stock movements were posted for any variances using the recorded disposition.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        {canCancel && <Button color="error" onClick={cancelSession} disabled={!!busy}>Cancel stocktake</Button>}
        <Box sx={{ flex: 1 }} />
        {canSubmit && <Button variant="outlined" onClick={submitSession} disabled={!!busy || lines.length === 0}>Submit for approval</Button>}
        {canApprove && <Button variant="contained" onClick={approveSession} disabled={!!busy}>Approve & post adjustments</Button>}
        <Button onClick={onClose} disabled={!!busy}>Close</Button>
      </DialogActions>
      {promptDialog}
    </Dialog>
  )
}
