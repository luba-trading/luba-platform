import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, ButtonBase, Chip, Divider, LinearProgress, List, ListItemButton, ListItemText,
  MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { dateTime } from '../lib/format'
import { downloadCsv } from '../lib/csv'
import {
  actionLabel, changedFields, formatValue, humanField, reasonOf, summarize, tableLabel, type AuditRow,
} from '../lib/auditDiff'

const PAGE = 50

interface Actor { id: string; label: string }
interface Filters { table: string; record: string; actor: Actor | null; from: string; to: string }
const NONE: Filters = { table: '', record: '', actor: null, from: '', to: '' }
const SYSTEM = 'system'

const COLUMNS = 'id, actor_id, action, table_name, record_id, old_data, new_data, created_at'

// The first moment after a calendar day, in Kampala, as the database reads it.
const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

async function fetchPage(f: Filters, before?: number) {
  let q = supabase.from('audit_log').select(COLUMNS).order('id', { ascending: false }).limit(PAGE + 1)
  if (f.table) q = q.eq('table_name', f.table)
  if (f.record.trim()) q = q.eq('record_id', f.record.trim())
  if (f.actor?.id === SYSTEM) q = q.is('actor_id', null)
  else if (f.actor) q = q.eq('actor_id', f.actor.id)
  if (f.from) q = q.gte('created_at', `${f.from}T00:00:00+03:00`)
  if (f.to) q = q.lt('created_at', `${nextDay(f.to)}T00:00:00+03:00`)
  if (before !== undefined) q = q.lt('id', before)
  const { data, error } = await q
  const all = (data ?? []) as AuditRow[]
  return { error: error?.message ?? null, rows: all.slice(0, PAGE), more: all.length > PAGE }
}

async function fetchNames(ids: string[]) {
  if (ids.length === 0) return {} as Record<string, string>
  const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', ids)
  const out: Record<string, string> = {}
  for (const p of (data ?? []) as { id: string; full_name: string | null; email: string | null }[]) {
    out[p.id] = p.full_name?.trim() || p.email || 'Unnamed person'
  }
  return out
}

/**
 * Who changed what, and when, for admins and auditors: every entry the database recorded, newest
 * first, filtered by table, record, person and date, with the fields that changed set out as before
 * and after. It only reads. The entries are written by the database itself and cannot be edited here.
 */
export default function AuditTrail() {
  const [tables, setTables] = useState<string[]>([])
  const [draft, setDraft] = useState<Filters>(NONE)
  const [applied, setApplied] = useState<Filters>(NONE)
  const [rows, setRows] = useState<AuditRow[]>([])
  const [more, setMore] = useState(false)
  const [names, setNames] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<number | null>(null)

  useEffect(() => {
    let active = true
    void supabase.rpc('list_audited_tables').then(({ data }) => {
      if (active) setTables(((data ?? []) as { table_name: string }[]).map((t) => t.table_name))
    })
    return () => { active = false }
  }, [])

  const withNames = useCallback(async (page: AuditRow[], known: Record<string, string>) => {
    const missing = [...new Set(page.map((r) => r.actor_id).filter((id): id is string => !!id && !known[id]))]
    const fresh = await fetchNames(missing)
    setNames((n) => ({ ...n, ...fresh }))
  }, [])

  useEffect(() => {
    let active = true
    void fetchPage(applied).then(async (p) => {
      if (!active) return
      setError(p.error)
      setRows(p.rows)
      setMore(p.more)
      setOpen(null)
      setLoading(false)
      await withNames(p.rows, {})
    })
    return () => { active = false }
  }, [applied, withNames])

  const loadMore = async () => {
    const last = rows[rows.length - 1]
    if (!last) return
    setLoading(true)
    const p = await fetchPage(applied, last.id)
    setLoading(false)
    setError(p.error)
    setRows((r) => [...r, ...p.rows])
    setMore(p.more)
    await withNames(p.rows, names)
  }

  const search = (f: Filters) => { setLoading(true); setApplied(f) }
  const who = (r: AuditRow) => (r.actor_id ? names[r.actor_id] ?? '…' : 'System')

  const exportCsv = () => downloadCsv('audit-trail.csv', [
    ['Entry', 'When', 'Person', 'Action', 'Table', 'Record', 'Reason', 'Changes'],
    ...rows.map((r) => [
      r.id, r.created_at, who(r), actionLabel(r.action), r.table_name, r.record_id ?? '', reasonOf(r) ?? '',
      changedFields(r).map((c) => `${c.field}: ${formatValue(c.from)} → ${formatValue(c.to)}`).join('; '),
    ]),
  ])

  return (
    <Stack spacing={2}>
      <Paper sx={{ p: 2 }}>
        <Stack spacing={2}>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' } }}>
            <TextField select label="What changed" value={draft.table}
              onChange={(e) => setDraft({ ...draft, table: e.target.value })}>
              <MenuItem value="">Everything</MenuItem>
              {tables.map((t) => <MenuItem key={t} value={t}>{tableLabel(t)}</MenuItem>)}
            </TextField>
            <TextField label="Record id" value={draft.record}
              onChange={(e) => setDraft({ ...draft, record: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') search(draft) }}
              helperText="The id of one lot, farmer, withdrawal and so on, to see its whole history." />
            <TextField label="From" type="date" value={draft.from}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
              slotProps={{ inputLabel: { shrink: true } }} />
            <TextField label="To" type="date" value={draft.to}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
              slotProps={{ inputLabel: { shrink: true } }} />
          </Box>
          <PersonPicker actor={draft.actor} onChange={(actor) => setDraft({ ...draft, actor })} />
          <Stack direction="row" spacing={1}>
            <Button variant="contained" onClick={() => search(draft)}>Search</Button>
            <Button onClick={() => { setDraft(NONE); search(NONE) }}
              disabled={JSON.stringify(draft) === JSON.stringify(NONE) && JSON.stringify(applied) === JSON.stringify(NONE)}>
              Clear
            </Button>
            <Box sx={{ flex: 1 }} />
            <Button onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
          </Stack>
        </Stack>
      </Paper>

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {!loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No entries match.</Typography></Paper>
      )}

      {rows.length > 0 && (
        <Paper>
          {rows.map((r, i) => (
            <Box key={r.id}>
              {i > 0 && <Divider />}
              <Entry row={r} who={who(r)} expanded={open === r.id}
                onToggle={() => setOpen(open === r.id ? null : r.id)}
                onHistory={(record) => { const f = { ...NONE, record }; setDraft(f); search(f) }} />
            </Box>
          ))}
        </Paper>
      )}
      {more && <Button onClick={() => void loadMore()} disabled={loading}>Load older entries</Button>}
      {rows.length > 0 && !more && (
        <Typography variant="body2" color="text.secondary">That is every entry that matches.</Typography>
      )}
    </Stack>
  )
}

interface EntryProps { row: AuditRow; who: string; expanded: boolean; onToggle: () => void; onHistory: (record: string) => void }

function Entry({ row, who, expanded, onToggle, onHistory }: EntryProps) {
  const [raw, setRaw] = useState(false)
  const reason = reasonOf(row)
  const changes = changedFields(row)
  return (
    <Box>
      <ButtonBase onClick={onToggle} aria-expanded={expanded} sx={{ display: 'block', width: '100%', textAlign: 'left', p: 2 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}>
          <Chip size="small" label={actionLabel(row.action)}
            color={row.action === 'DELETE' ? 'error' : row.action === 'INSERT' ? 'success' : 'default'} />
          <Typography sx={{ fontWeight: 600 }}>{tableLabel(row.table_name)}</Typography>
          <Typography variant="body2" color="text.secondary">{who} · {dateTime(row.created_at)}</Typography>
        </Stack>
        <Typography variant="body2" sx={{ mt: 0.5 }}>{summarize(row)}</Typography>
      </ButtonBase>
      {expanded && (
        <Stack spacing={1.5} sx={{ px: 2, pb: 2 }}>
          {reason && <Alert severity="info">Reason given: {reason}</Alert>}
          {changes.length > 0 && (
            <Box sx={{ display: 'grid', gap: 0.5, gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr) minmax(0,1fr)' }}>
              <Typography variant="caption" color="text.secondary">Field</Typography>
              <Typography variant="caption" color="text.secondary">Before</Typography>
              <Typography variant="caption" color="text.secondary">After</Typography>
              {changes.map((c) => (
                <Box key={c.field} sx={{ display: 'contents' }}>
                  <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{humanField(c.field)}</Typography>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{c.from === undefined ? '' : formatValue(c.from)}</Typography>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{c.to === undefined ? '' : formatValue(c.to)}</Typography>
                </Box>
              ))}
            </Box>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            Entry {row.id}{row.record_id ? ` · Record ${row.record_id}` : ''}
          </Typography>
          <Stack direction="row" spacing={1}>
            {row.record_id && <Button size="small" onClick={() => onHistory(row.record_id!)}>History of this record</Button>}
            <Button size="small" onClick={() => setRaw(!raw)}>{raw ? 'Hide full entry' : 'Show full entry'}</Button>
          </Stack>
          {raw && (
            <Box component="pre" sx={{ m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: 1, overflow: 'auto', fontSize: 12 }}>
              {JSON.stringify({ before: row.old_data, after: row.new_data }, null, 2)}
            </Box>
          )}
        </Stack>
      )}
    </Box>
  )
}

interface PickerProps { actor: Actor | null; onChange: (a: Actor | null) => void }

function PersonPicker({ actor, onChange }: PickerProps) {
  const [term, setTerm] = useState('')
  const [matches, setMatches] = useState<Actor[]>([])

  useEffect(() => {
    // Characters that mean something in a PostgREST filter are not part of a name.
    const q = term.replace(/[%,()*\\]/g, ' ').trim()
    if (actor || q.length < 2) return
    let active = true
    const timer = setTimeout(() => {
      void supabase.from('profiles').select('id, full_name, email')
        .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`).limit(8)
        .then(({ data }) => {
          if (!active) return
          setMatches(((data ?? []) as { id: string; full_name: string | null; email: string | null }[])
            .map((p) => ({ id: p.id, label: [p.full_name, p.email].filter(Boolean).join(' · ') || 'Unnamed person' })))
        })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [term, actor])

  if (actor) {
    return (
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
        <Typography variant="body2" color="text.secondary">Made by</Typography>
        <Chip label={actor.label} onDelete={() => { onChange(null); setTerm(''); setMatches([]) }} />
      </Stack>
    )
  }
  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
        <TextField label="Made by" value={term} onChange={(e) => setTerm(e.target.value)} sx={{ flex: 1 }}
          helperText="Search by name or email." />
        <Button sx={{ mt: 1 }} onClick={() => onChange({ id: SYSTEM, label: 'System (no signed-in person)' })}>
          System actions
        </Button>
      </Stack>
      {term.trim().length >= 2 && matches.length > 0 && (
        <Paper variant="outlined">
          <List dense disablePadding>
            {matches.map((m) => (
              <ListItemButton key={m.id} onClick={() => onChange(m)}>
                <ListItemText primary={m.label} />
              </ListItemButton>
            ))}
          </List>
        </Paper>
      )}
    </Stack>
  )
}
