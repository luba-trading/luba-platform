import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  InputAdornment, LinearProgress, MenuItem, Paper, Stack, Switch, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateTime } from '../../lib/format'
import OpeningCosts from './OpeningCosts'
import {
  bpsAsPercent, cautionApplies, changesFrom, describeValue, parseDraft, problems, settingGroups, toDraft,
  type Change, type Draft, type SettingField, type Stored,
} from './settingsFields'

const adornment: Record<string, string> = {
  ugx: 'UGX', seconds: 'seconds', minutes: 'minutes', hours: 'hours', days: 'days', grams: 'g', bps: 'bps',
}

async function loadSettings() {
  const { data, error } = await supabase.from('platform_settings').select('*').maybeSingle()
  return { error: error?.message ?? null, row: (data ?? null) as (Stored & { updated_at?: string }) | null }
}

export default function PlatformSettings() {
  const [stored, setStored] = useState<(Stored & { updated_at?: string }) | null>(null)
  const [draft, setDraft] = useState<Draft>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [reviewing, setReviewing] = useState(false)

  const apply = useCallback((d: Awaited<ReturnType<typeof loadSettings>>) => {
    setError(d.error)
    if (d.row) {
      setStored(d.row)
      setDraft(toDraft(d.row))
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    void loadSettings().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [apply])

  const base = stored ? toDraft(stored) : {}
  const errors = stored ? problems(draft) : {}
  const changes = stored && Object.keys(errors).length === 0 ? changesFrom(stored, draft) : []
  const canReview = changes.length > 0

  const set = (key: string, value: string | boolean) => {
    setSaved(false)
    setDraft((d) => ({ ...d, [key]: value }))
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {saved && <Alert severity="success" onClose={() => setSaved(false)}>Settings saved. The change applies straight away.</Alert>}

      {stored && (
        <>
          <Typography color="text.secondary">
            These settings apply to every investor straight away. Each change is recorded with who made it and why.
            {stored.updated_at ? ` Last changed ${dateTime(stored.updated_at)}.` : ''}
          </Typography>

          {settingGroups.map((group) => (
            <section key={group.title}>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>{group.title}</Typography>
              <Paper sx={{ p: 2 }}>
                <Stack spacing={2.5}>
                  {group.fields.map((f) => (
                    <FieldRow key={f.key} field={f} draft={draft} error={errors[f.key]}
                      changed={draft[f.key] !== base[f.key]} onChange={set} />
                  ))}
                </Stack>
              </Paper>
            </section>
          ))}

          <Paper sx={{ p: 2, position: 'sticky', bottom: 8, zIndex: 1 }} elevation={4}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                {Object.keys(errors).length > 0
                  ? 'Fix the highlighted settings to continue.'
                  : changes.length === 0 ? 'No changes.' : `${changes.length} change${changes.length === 1 ? '' : 's'} to review.`}
              </Typography>
              <Button onClick={() => { setDraft(toDraft(stored)); setSaved(false) }}
                disabled={changes.length === 0 && Object.keys(errors).length === 0}>
                Discard
              </Button>
              <Button variant="contained" onClick={() => setReviewing(true)} disabled={!canReview}>
                Review changes
              </Button>
            </Stack>
          </Paper>

          <OpeningCosts />
        </>
      )}

      {reviewing && stored && (
        <ReviewDialog changes={changes} onClose={() => setReviewing(false)}
          onSaved={() => {
            setReviewing(false)
            setSaved(true)
            void loadSettings().then(apply)
          }} />
      )}
    </Stack>
  )
}

interface RowProps {
  field: SettingField
  draft: Draft
  error?: string
  changed: boolean
  onChange: (key: string, value: string | boolean) => void
}

function FieldRow({ field: f, draft, error, changed, onChange }: RowProps) {
  const sx = changed ? { '& .MuiOutlinedInput-notchedOutline': { borderColor: 'warning.main' } } : undefined

  if (f.kind === 'switch') {
    return (
      <Box>
        <FormControlLabel
          control={<Switch checked={Boolean(draft[f.key])} onChange={(e) => onChange(f.key, e.target.checked)} />}
          label={f.label} />
        {f.help && <Typography variant="body2" color="text.secondary" sx={{ ml: 6 }}>{f.help}</Typography>}
      </Box>
    )
  }

  if (f.kind === 'choice') {
    return (
      <TextField select label={f.label} value={String(draft[f.key])} sx={sx}
        onChange={(e) => onChange(f.key, e.target.value)} helperText={f.help || ' '}>
        {f.options.map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
      </TextField>
    )
  }

  const parsed = parseDraft(f, draft[f.key])
  const help = error
    ?? [f.help, f.unit === 'bps' && typeof parsed === 'number' ? `= ${bpsAsPercent(parsed)}` : ''].filter(Boolean).join(' ')
  return (
    <TextField label={f.label} value={String(draft[f.key])} sx={sx}
      onChange={(e) => onChange(f.key, e.target.value)} inputMode="numeric"
      error={!!error} helperText={help || ' '}
      slotProps={{ input: { endAdornment: adornment[f.unit]
        ? <InputAdornment position="end">{adornment[f.unit]}</InputAdornment> : undefined } }} />
  )
}

interface ReviewProps { changes: Change[]; onClose: () => void; onSaved: () => void }

// Mounted only while open so each review starts with an empty reason.
function ReviewDialog({ changes, onClose, onSaved }: ReviewProps) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const cautions = changes.filter((c) => cautionApplies(c.field, c.to))

  const save = async () => {
    setBusy(true)
    setError(null)
    const payload = Object.fromEntries(changes.map((c) => [c.field.key, c.to]))
    const { error: rpcError } = await supabase.rpc('update_platform_settings', {
      _changes: payload, _note: note.trim(),
    })
    setBusy(false)
    if (rpcError) return setError(rpcError.message)
    onSaved()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Save {changes.length} change{changes.length === 1 ? '' : 's'}?</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {changes.map((c) => (
              <li key={c.field.key}>
                <Typography>
                  <strong>{c.field.label}:</strong> {describeValue(c.field, c.from)} → {describeValue(c.field, c.to)}
                </Typography>
              </li>
            ))}
          </Box>
          {cautions.map((c) => (
            <Alert key={c.field.key} severity="warning">{c.field.label}: {c.field.caution}</Alert>
          ))}
          <TextField label="Why are you changing this?" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} autoFocus helperText="Recorded with the change." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || note.trim() === ''}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
