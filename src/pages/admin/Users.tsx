import { useEffect, useState } from 'react'
import {
  Alert, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogContentText,
  DialogTitle, Divider, FormControlLabel, FormGroup, LinearProgress, MenuItem, Paper, Stack,
  TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { formatUGX } from '../../lib/format'
import { restrictionLabel } from '../../lib/accountStatus'
import type {
  AccountRestriction, AccountStatus, AccountStatusEvent, AdminUser, KycStatus,
} from '../../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })

const RESTRICTIONS = Object.keys(restrictionLabel) as AccountRestriction[]

const statusLabel: Record<AccountStatus, string> = {
  active: 'Active', restricted: 'Restricted', suspended: 'Suspended', closed: 'Closed',
}
const statusColor: Record<AccountStatus, 'success' | 'warning' | 'error' | 'default'> = {
  active: 'success', restricted: 'warning', suspended: 'error', closed: 'default',
}
const kycLabel: Record<KycStatus, string> = {
  not_submitted: 'KYC not submitted', pending: 'KYC pending', approved: 'KYC approved', rejected: 'KYC rejected',
}

const statusHelp: Record<AccountStatus, string> = {
  active: 'Full access.',
  restricted: 'Stays signed in and can see their holdings, but is blocked from the activities ticked below.',
  suspended: 'Signed in but cannot do anything. Use while something is investigated.',
  closed: 'Only allowed when the account holds no money or stock and nothing is in progress.',
}

async function loadUsers(search: string) {
  const { data, error } = await supabase.rpc('admin_list_users', { _search: search || null, _limit: 50 })
  return { error: error?.message ?? null, users: (data ?? []) as AdminUser[] }
}

export default function Users() {
  const { profile } = useAuth()
  const [search, setSearch] = useState('')
  const [users, setUsers] = useState<AdminUser[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const [acting, setActing] = useState<AdminUser | null>(null)

  // Search as the admin types, after a short pause.
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      void loadUsers(search.trim()).then((d) => {
        if (!active) return
        setError(d.error)
        setUsers(d.users)
        setLoading(false)
      })
    }, 250)
    return () => { active = false; clearTimeout(timer) }
  }, [search, version])

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h3" component="h2">Users</Typography>
        <Typography variant="body2" color="text.secondary">
          Find an account, see where it stands, and restrict, suspend or close it. Every change needs a
          reason and is kept in the account’s history.
        </Typography>
      </Box>

      <TextField label="Search by name, email or phone" value={search}
        onChange={(e) => setSearch(e.target.value)} size="small" fullWidth />

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {!loading && users.length === 0 && !error && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No one matches that search.</Typography></Paper>
      )}

      {users.length > 0 && (
        <Paper>
          {users.map((u, i) => (
            <Box key={u.id}>
              {i > 0 && <Divider />}
              <Stack spacing={1} sx={{ p: 2 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{u.full_name || u.email || 'Unnamed account'}</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                      {[u.email, u.phone].filter(Boolean).join(' · ')}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Joined {dateTime.format(new Date(u.created_at))} · wallet {formatUGX(u.wallet_ugx)}
                    </Typography>
                  </Box>
                  <Button size="small" variant="outlined" onClick={() => setActing(u)}
                    disabled={u.id === profile?.id}>
                    {u.id === profile?.id ? 'This is you' : 'Status & history'}
                  </Button>
                </Box>
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Chip size="small" color={statusColor[u.account_status]} label={statusLabel[u.account_status]} />
                  {u.restrictions.map((r) => (
                    <Chip key={r} size="small" variant="outlined" color="warning" label={`No ${restrictionLabel[r].toLowerCase()}`} />
                  ))}
                  <Chip size="small" variant="outlined" label={kycLabel[u.kyc_status]} />
                  {u.roles.filter((r) => r !== 'investor').map((r) => (
                    <Chip key={r} size="small" variant="outlined" label={r.replace(/_/g, ' ')} />
                  ))}
                </Stack>
              </Stack>
            </Box>
          ))}
        </Paper>
      )}

      {acting && (
        <StatusDialog user={acting} onClose={() => setActing(null)}
          onDone={() => { setActing(null); setVersion((v) => v + 1) }} />
      )}
    </Stack>
  )
}

const describeState = (status: AccountStatus, restrictions: AccountRestriction[]) =>
  status === 'restricted'
    ? `Restricted (${restrictions.map((r) => restrictionLabel[r].toLowerCase()).join(', ')})`
    : statusLabel[status]

// Mounted only while open so each change starts with a clean form.
function StatusDialog({ user, onClose, onDone }: { user: AdminUser; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState<AccountStatus>(user.account_status)
  const [restrictions, setRestrictions] = useState<AccountRestriction[]>(user.restrictions)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [history, setHistory] = useState<AccountStatusEvent[] | null>(null)

  useEffect(() => {
    let active = true
    void supabase.rpc('admin_account_status_history', { _user: user.id }).then(({ data }) => {
      if (active) setHistory((data ?? []) as AccountStatusEvent[])
    })
    return () => { active = false }
  }, [user.id])

  const toggle = (r: AccountRestriction) =>
    setRestrictions((cur) => (cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r]))

  const unchanged = status === user.account_status
    && (status !== 'restricted' || (restrictions.length === user.restrictions.length
      && restrictions.every((r) => user.restrictions.includes(r))))
  const missingRestriction = status === 'restricted' && restrictions.length === 0
  const canSave = !busy && !unchanged && !missingRestriction && reason.trim() !== ''

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('set_account_status', {
      _user: user.id,
      _status: status,
      _restrictions: status === 'restricted' ? restrictions : [],
      _reason: reason.trim(),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{user.full_name || user.email}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            Now: <strong>{describeState(user.account_status, user.restrictions)}</strong>. The reason is for staff only;
            the investor is only told to contact support.
          </DialogContentText>

          <TextField select label="Set status to" value={status} onChange={(e) => setStatus(e.target.value as AccountStatus)} fullWidth>
            {(Object.keys(statusLabel) as AccountStatus[]).map((s) => (
              <MenuItem key={s} value={s}>{statusLabel[s]}</MenuItem>
            ))}
          </TextField>
          <Typography variant="body2" color="text.secondary">{statusHelp[status]}</Typography>

          {status === 'restricted' && (
            <FormGroup>
              {RESTRICTIONS.map((r) => (
                <FormControlLabel key={r} label={`Block ${restrictionLabel[r].toLowerCase()}`}
                  control={<Checkbox checked={restrictions.includes(r)} onChange={() => toggle(r)} />} />
              ))}
            </FormGroup>
          )}

          <TextField label="Reason (kept in the history)" value={reason} onChange={(e) => setReason(e.target.value)}
            multiline minRows={2} required />
          {error && <Alert severity="error">{error}</Alert>}

          <Divider />
          <Typography variant="subtitle2">History</Typography>
          {history === null && <LinearProgress />}
          {history?.length === 0 && <Typography variant="body2" color="text.secondary">No changes yet.</Typography>}
          {history?.map((h) => (
            <Box key={h.id}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {describeState(h.from_status, h.from_restrictions)} → {describeState(h.to_status, h.to_restrictions)}
              </Typography>
              <Typography variant="body2">{h.reason}</Typography>
              <Typography variant="caption" color="text.secondary">
                {h.changed_by_name ?? 'Unknown'} · {dateTime.format(new Date(h.created_at))}
              </Typography>
            </Box>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" color={status === 'suspended' || status === 'closed' ? 'error' : 'primary'}
          onClick={() => void submit()} disabled={!canSave}>
          {busy ? 'Saving…' : 'Save change'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
