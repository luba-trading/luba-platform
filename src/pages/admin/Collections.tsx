import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatKg } from '../../lib/format'
import type { AdminCollection } from '../../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })
const dateOnly = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium' })

const SELECT = 'id, hub_id, commodity_id, grams, collector_name, collector_phone, preferred_date, collection_code, ' +
  'status, note, created_at, released_at, failed_code_attempts, investor:profiles!investor_id(full_name, email)'

async function loadCollections() {
  const [c, h, m] = await Promise.all([
    supabase.from('collection_requests').select(SELECT)
      .in('status', ['requested', 'approved', 'locked']).order('created_at', { ascending: true }),
    supabase.from('hubs').select('id, name'),
    supabase.from('commodities').select('id, name'),
  ])
  return {
    error: (c.error ?? h.error ?? m.error)?.message ?? null,
    open: (c.data ?? []) as unknown as AdminCollection[],
    names: new Map([...(h.data ?? []), ...(m.data ?? [])].map((x) => [x.id as string, x.name as string])),
  }
}

type Action = 'approve' | 'reject' | 'cancel' | 'unlock'

export default function Collections() {
  const [open, setOpen] = useState<AdminCollection[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [acting, setActing] = useState<{ c: AdminCollection; action: Action } | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadCollections>>) => {
    setError(d.error)
    setOpen(d.open)
    setNames(d.names)
    setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadCollections()), [])

  useEffect(() => {
    let active = true
    void loadCollections().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [])

  const describe = (c: AdminCollection) => (
    <Box>
      <Typography sx={{ fontWeight: 600 }}>
        {formatKg(c.grams)} {names.get(c.commodity_id)} · {names.get(c.hub_id)}
      </Typography>
      <Typography variant="body2">
        {c.investor?.full_name || c.investor?.email} · collector {c.collector_name}{c.collector_phone ? `, ${c.collector_phone}` : ''}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Requested {dateTime.format(new Date(c.created_at))}
        {c.preferred_date ? ` · wants ${dateOnly.format(new Date(c.preferred_date))}` : ''}
      </Typography>
    </Box>
  )

  const sections: { title: string; empty: string; items: AdminCollection[]; actions: [Action, string][] }[] = [
    { title: 'Collections to approve', empty: 'No collection requests are waiting.',
      items: open.filter((c) => c.status === 'requested'), actions: [['approve', 'Approve'], ['reject', 'Reject']] },
    { title: 'On hold after wrong codes', empty: '',
      items: open.filter((c) => c.status === 'locked'), actions: [['unlock', 'Unlock'], ['cancel', 'Cancel']] },
    { title: 'Approved, waiting for pickup', empty: 'Nothing is waiting for pickup.',
      items: open.filter((c) => c.status === 'approved'), actions: [['cancel', 'Cancel (no-show)']] },
  ]

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {sections.map((s) => (s.items.length === 0 && !s.empty) ? null : (
        <section key={s.title}>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>{s.title}</Typography>
          {s.items.length === 0 && !loading ? (
            <Paper sx={{ p: 3 }}><Typography color="text.secondary">{s.empty}</Typography></Paper>
          ) : (
            <Paper>
              {s.items.map((c, i) => (
                <Box key={c.id}>
                  {i > 0 && <Divider />}
                  <Stack spacing={1.5} sx={{ p: 2 }}>
                    {describe(c)}
                    {c.status === 'locked' && (
                      <Typography variant="body2" color="error">
                        {c.failed_code_attempts} wrong codes were entered at the hub. Contact the investor before unlocking.
                      </Typography>
                    )}
                    <Stack direction="row" spacing={1}>
                      {s.actions.map(([action, label]) => (
                        <Button key={action} size="small" variant={action === 'approve' || action === 'unlock' ? 'contained' : 'text'}
                          color={action === 'reject' || action === 'cancel' ? 'error' : 'primary'}
                          onClick={() => setActing({ c, action })}>{label}</Button>
                      ))}
                    </Stack>
                  </Stack>
                </Box>
              ))}
            </Paper>
          )}
        </section>
      ))}
      {acting && (
        <ActionDialog c={acting.c} action={acting.action} onClose={() => setActing(null)}
          onDone={() => { setActing(null); void reload() }} onStale={() => void reload()} />
      )}
    </Stack>
  )
}

const copy: Record<Action, { title: string; button: string; field: string; required: boolean; text: string }> = {
  approve: { title: 'Approve this collection?', button: 'Approve', field: 'Note (optional)', required: false,
    text: 'The investor will see their collection code and the hub can release the produce against it.' },
  reject: { title: 'Reject this collection?', button: 'Reject', field: 'Reason (the investor sees this)', required: true,
    text: 'The reserved produce goes back to the investor’s available holdings.' },
  cancel: { title: 'Cancel this collection?', button: 'Cancel collection', field: 'Reason (the investor sees this)', required: true,
    text: 'The reserved produce goes back to the investor’s available holdings.' },
  unlock: { title: 'Unlock this collection?', button: 'Unlock', field: 'Why it is safe (e.g. confirmed with investor by phone)', required: true,
    text: 'The hub can try the code again. Only unlock after confirming with the investor.' },
}

interface DialogProps { c: AdminCollection; action: Action; onClose: () => void; onDone: () => void; onStale: () => void }

// Mounted only while open so each decision starts with a clean form.
function ActionDialog({ c, action, onClose, onDone, onStale }: DialogProps) {
  const t = copy[action]
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true)
    setError(null)
    const value = note.trim() || null
    const { error: e } =
      action === 'approve' || action === 'reject'
        ? await supabase.rpc('review_collection', { _request_id: c.id, _approve: action === 'approve', _note: value })
        : action === 'cancel'
          ? await supabase.rpc('cancel_collection', { _request_id: c.id, _note: value })
          : await supabase.rpc('unlock_collection', { _request_id: c.id, _note: value })
    setBusy(false)
    if (e) {
      if (/already|not locked/i.test(e.message)) onStale()
      return setError(e.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>{t.text}</DialogContentText>
          <TextField label={t.field} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} autoFocus />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" color={action === 'reject' || action === 'cancel' ? 'error' : 'primary'}
          onClick={() => void submit()} disabled={busy || (t.required && note.trim() === '')}>
          {busy ? 'Saving…' : t.button}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
