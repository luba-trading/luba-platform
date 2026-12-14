import { usePrompt } from '../../components/usePrompt'
import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import type { AdminUser, AppRole, RoleChangeRequest, StaffInvite } from '../../lib/types'
import { dateTime } from '../../lib/format'


const roleLabel: Record<AppRole, string> = {
  investor: 'Investor',
  corporate_investor: 'Corporate investor',
  farmer: 'Farmer',
  hub_manager: 'Hub manager',
  platform_admin: 'Platform admin',
  auditor: 'Auditor',
  marketing_agent: 'Marketing agent',
  bulk_buyer: 'Bulk buyer',
}

/** Roles worth asking for. `investor` comes with every account and is not offered. */
const GRANTABLE: AppRole[] = ['hub_manager', 'platform_admin', 'auditor', 'marketing_agent', 'bulk_buyer', 'farmer', 'corporate_investor']
const INVITABLE: AppRole[] = ['hub_manager', 'platform_admin', 'auditor', 'marketing_agent', 'bulk_buyer']

interface HubOption { id: string; name: string; code: string }

async function loadAll() {
  const [q, u, inv, hubs] = await Promise.all([
    supabase.rpc('list_role_change_requests', { _pending_only: false }),
    supabase.rpc('admin_list_users', { _search: null, _limit: 200 }),
    supabase.rpc('list_staff_invites', { _status: null }),
    supabase.from('hubs').select('id, name, code').eq('is_active', true).order('name'),
  ])
  return {
    error: (q.error ?? u.error ?? inv.error ?? hubs.error)?.message ?? null,
    requests: (q.data ?? []) as RoleChangeRequest[],
    users: (u.data ?? []) as AdminUser[],
    invites: (inv.data ?? []) as StaffInvite[],
    hubs: (hubs.data ?? []) as HubOption[],
  }
}

const who = (r: RoleChangeRequest) => r.user_name || r.user_email || 'Unknown user'

/**
 * Roles, and the rule that handing one out takes two people.
 *
 * Nothing here grants anything: an admin asks, and a different admin agrees.
 * The screen is arranged around that — first the change you want to ask for,
 * then what is waiting on somebody else, then what has already been decided.
 *
 * Your own requests show as "waiting for another admin" instead of an approve
 * button, because the database refuses self-approval and a button that fails is
 * worse than no button.
 */
export default function RoleRequests() {
  const { ask, promptDialog } = usePrompt()
  const [requests, setRequests] = useState<RoleChangeRequest[]>([])
  const [users, setUsers] = useState<AdminUser[]>([])
  const [invites, setInvites] = useState<StaffInvite[]>([])
  const [hubs, setHubs] = useState<HubOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  const [inviting, setInviting] = useState(false)
  const [deciding, setDeciding] = useState<{ r: RoleChangeRequest; action: 'approve' | 'reject' } | null>(null)
  const [approvingInvite, setApprovingInvite] = useState<StaffInvite | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadAll>>) => {
    setError(d.error)
    setRequests(d.requests)
    setUsers(d.users)
    setInvites(d.invites)
    setHubs(d.hubs)
    setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadAll()), [])

  useEffect(() => {
    let active = true
    void loadAll().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [])

  const pending = requests.filter((r) => r.status === 'pending')
  const decided = requests.filter((r) => r.status !== 'pending').slice(0, 10)
  const pendingInvites = invites.filter((i) => i.status === 'pending')
  const decidedInvites = invites.filter((i) => i.status !== 'pending').slice(0, 10)

  const revokeInvite = async (invite: StaffInvite) => {
    const v = await ask('Revoke this invite?', 'Revoke', [{ name: 'reason', label: 'Reason (optional)' }])
    if (!v) return
    const reason = v.reason
    const { error: e } = await supabase.rpc('revoke_staff_invite', { _invite_id: invite.id, _reason: reason || null })
    if (e) { setError(e.message); return }
    void reload()
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}

      <Alert severity="info">
        A role change takes two admins: one asks with a reason, a different one agrees. Nobody can
        grant themselves a role, and the last admin cannot be removed. Staff accounts are provisioned
        by invite (not self-signup): after approval the account is created and the staff member signs in
        directly with email and the initial password set at approval.
      </Alert>

      <section>
        <Stack direction="row" sx={{ alignItems: 'center', mb: 1.5 }}>
          <Typography variant="h3" component="h2" sx={{ flex: 1 }}>Waiting for a second admin</Typography>
          <Button variant="contained" onClick={() => setAsking(true)}>Ask for a role change</Button>
        </Stack>
        {pending.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">Nothing is waiting.</Typography></Paper>
        ) : (
          <Paper>
            {pending.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>
                      {r.action === 'grant' ? 'Give' : 'Remove'} {roleLabel[r.role]} · {who(r)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Asked by {r.requested_by_name || 'an admin'} on {dateTime(r.requested_at)}
                    </Typography>
                    <Typography variant="body2">“{r.reason}”</Typography>
                  </Box>
                  {r.can_decide ? (
                    <Stack direction="row" spacing={1}>
                      <Button variant="contained" size="small"
                        onClick={() => setDeciding({ r, action: 'approve' })}>Approve</Button>
                      <Button color="error" size="small"
                        onClick={() => setDeciding({ r, action: 'reject' })}>Reject</Button>
                    </Stack>
                  ) : (
                    <Typography variant="body2" color="warning.main">
                      You asked for this one, so another admin has to decide it.
                    </Typography>
                  )}
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      <section>
        <Stack direction="row" sx={{ alignItems: 'center', mb: 1.5 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h3" component="h2">Staff invites</Typography>
            <Typography variant="body2" color="text.secondary">
              For people who do not have an account yet. A different admin approves and sets the initial password.
            </Typography>
          </Box>
          <Button variant="contained" onClick={() => setInviting(true)}>Invite staff member</Button>
        </Stack>
        {pendingInvites.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No pending staff invites.</Typography></Paper>
        ) : (
          <Paper>
            {pendingInvites.map((inv, i) => (
              <Box key={inv.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Box>
                    <Typography sx={{ fontWeight: 600 }}>
                      {inv.full_name || inv.email} · {roleLabel[inv.role]}{inv.hub_name ? ` (${inv.hub_name})` : ''}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {inv.email} · Asked by {inv.requested_by_name || 'an admin'} on {dateTime(inv.requested_at)} · Expires {dateTime(inv.expires_at)}
                    </Typography>
                    <Typography variant="body2">“{inv.reason}”</Typography>
                  </Box>
                  {inv.can_approve ? (
                    <Stack direction="row" spacing={1}>
                      <Button variant="contained" size="small" onClick={() => setApprovingInvite(inv)}>Approve &amp; create account</Button>
                      <Button color="error" size="small" onClick={() => void revokeInvite(inv)}>Revoke</Button>
                    </Stack>
                  ) : (
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Typography variant="body2" color="warning.main" sx={{ flex: 1 }}>
                        You asked for this one, so another admin has to approve it.
                      </Typography>
                      <Button color="inherit" size="small" onClick={() => void revokeInvite(inv)}>Revoke</Button>
                    </Stack>
                  )}
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {decided.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recently decided role changes</Typography>
          <Paper>
            {decided.map((r, i) => {
              const chip =
                r.status === 'approved' ? { label: 'Approved', color: 'success' as const }
                  : r.status === 'rejected' ? { label: 'Rejected', color: 'error' as const }
                    : { label: 'Withdrawn', color: 'default' as const }
              return (
                <Box key={r.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>
                        {roleLabel[r.role]} {r.action === 'grant' ? 'given' : 'removed'} · {who(r)}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {r.decided_by_name ? `Decided by ${r.decided_by_name}` : 'No decision recorded'}
                        {r.decided_at ? ` on ${dateTime(r.decided_at)}` : ''}
                        {r.decision_note ? ` · ${r.decision_note}` : ''}
                      </Typography>
                    </Box>
                    <Chip size="small" label={chip.label} color={chip.color} />
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        </section>
      )}

      {decidedInvites.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recent staff invites</Typography>
          <Paper>
            {decidedInvites.map((inv, i) => {
              const chip =
                inv.status === 'activated' ? { label: 'Activated', color: 'success' as const }
                  : inv.status === 'approved' ? { label: 'Approved', color: 'info' as const }
                    : inv.status === 'revoked' ? { label: 'Revoked', color: 'default' as const }
                      : inv.status === 'expired' ? { label: 'Expired', color: 'default' as const }
                        : { label: 'Failed', color: 'error' as const }
              return (
                <Box key={inv.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>
                        {inv.full_name || inv.email} · {roleLabel[inv.role]}{inv.hub_name ? ` (${inv.hub_name})` : ''}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {inv.email}
                        {inv.decided_by_name ? ` · Decided by ${inv.decided_by_name}` : ''}
                        {inv.decided_at ? ` on ${dateTime(inv.decided_at)}` : ''}
                        {inv.decision_note ? ` · ${inv.decision_note}` : ''}
                        {inv.error_message ? ` · ${inv.error_message}` : ''}
                      </Typography>
                    </Box>
                    <Chip size="small" label={chip.label} color={chip.color} />
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        </section>
      )}

      {asking && (
        <AskDialog users={users} onClose={() => setAsking(false)}
          onDone={() => { setAsking(false); void reload() }} />
      )}
      {deciding && (
        <DecideDialog request={deciding.r} action={deciding.action} onClose={() => setDeciding(null)}
          onDone={() => { setDeciding(null); void reload() }} onStale={() => void reload()} />
      )}
      {inviting && (
        <InviteStaffDialog hubs={hubs} onClose={() => setInviting(false)} onDone={() => { setInviting(false); void reload() }} />
      )}
      {approvingInvite && (
        <ApproveInviteDialog invite={approvingInvite} onClose={() => setApprovingInvite(null)} onDone={() => { setApprovingInvite(null); void reload() }} />
      )}
      {promptDialog}
    </Stack>
  )
}

function AskDialog({ users, onClose, onDone }: {
  users: AdminUser[]; onClose: () => void; onDone: () => void
}) {
  const [userId, setUserId] = useState('')
  const [role, setRole] = useState<AppRole>('hub_manager')
  const [action, setAction] = useState<'grant' | 'revoke'>('grant')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const person = users.find((u) => u.id === userId)
  const hasRole = !!person?.roles.includes(role)
  // The reason is the whole point of the request, so it is required here too.
  const ready = !!userId && reason.trim().length > 0
  const inconsistent = !!person && ((action === 'grant' && hasRole) || (action === 'revoke' && !hasRole))

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_role_change', {
      _user_id: userId, _role: role, _action: action, _reason: reason.trim(),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Ask for a role change</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <DialogContentText>
            For an existing account. Another admin has to approve this. Nothing changes until they do.
          </DialogContentText>
          <TextField select label="Person" value={userId} onChange={(e) => setUserId(e.target.value)} autoFocus>
            {users.map((u) => (
              <MenuItem key={u.id} value={u.id}>
                {u.full_name || u.email || u.id}
                {u.roles.length > 1 ? ` — ${u.roles.filter((r) => r !== 'investor').map((r) => roleLabel[r]).join(', ')}` : ''}
              </MenuItem>
            ))}
          </TextField>
          <TextField select label="Change" value={action} onChange={(e) => setAction(e.target.value as 'grant' | 'revoke')}>
            <MenuItem value="grant">Give a role</MenuItem>
            <MenuItem value="revoke">Remove a role</MenuItem>
          </TextField>
          <TextField select label="Role" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
            {GRANTABLE.map((r) => (
              <MenuItem key={r} value={r} disabled={!!person && (action === 'grant') === person.roles.includes(r)}>
                {roleLabel[r]}
                {person?.roles.includes(r) ? ' (has it)' : ''}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Why?" value={reason} onChange={(e) => setReason(e.target.value)}
            multiline minRows={2} required
            helperText="Another admin will read this before agreeing."
          />
          {inconsistent && (
            <Alert severity="warning">
              {action === 'grant'
                ? 'That person already has this role.'
                : 'That person does not have this role.'}
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready || inconsistent}>
          {busy ? 'Asking…' : 'Ask for approval'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function DecideDialog({ request: r, action, onClose, onDone, onStale }: {
  request: RoleChangeRequest; action: 'approve' | 'reject'
  onClose: () => void; onDone: () => void; onStale: () => void
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const approve = action === 'approve'
  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = approve
      ? await supabase.rpc('approve_role_change', { _request_id: r.id, _note: note.trim() || null })
      : await supabase.rpc('reject_role_change', { _request_id: r.id, _reason: note.trim() })
    setBusy(false)
    if (e) {
      if (/already|nobody able/i.test(e.message)) onStale()
      return setError(e.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{approve ? 'Approve this role change?' : 'Reject this role change?'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            {approve
              ? `${who(r)} will ${r.action === 'grant' ? 'be given' : 'lose'} the ${roleLabel[r.role]} role as soon as you approve.`
              : `${who(r)} will not ${r.action === 'grant' ? 'be given' : 'lose'} the ${roleLabel[r.role]} role.`}
            {' '}Asked by {r.requested_by_name || 'an admin'}: “{r.reason}”
          </DialogContentText>
          <TextField
            label={approve ? 'Note (optional)' : 'Why are you rejecting?'}
            value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} required={!approve} autoFocus
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={approve ? 'primary' : 'error'}
          onClick={() => void submit()} disabled={busy || (!approve && note.trim() === '')}>
          {busy ? 'Saving…' : approve ? 'Approve' : 'Reject'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function InviteStaffDialog({ hubs, onClose, onDone }: {
  hubs: HubOption[]; onClose: () => void; onDone: () => void
}) {
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<AppRole>('hub_manager')
  const [hubId, setHubId] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const needsHub = role === 'hub_manager'
  const ready = email.includes('@') && reason.trim().length > 0 && (!needsHub || !!hubId)

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_staff_invite', {
      _email: email.trim().toLowerCase(),
      _full_name: fullName.trim() || null,
      _role: role,
      _hub_id: needsHub ? hubId : null,
      _reason: reason.trim(),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Invite a staff member</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <DialogContentText>
            For a person who does not have an account yet. A different admin must approve this before the
            account is created. The staff member will sign in directly with email and the initial password
            set at approval (no email code).
          </DialogContentText>
          <TextField label="Email address" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus fullWidth />
          <TextField label="Full name (optional)" value={fullName} onChange={(e) => setFullName(e.target.value)} fullWidth />
          <TextField select label="Role" value={role} onChange={(e) => setRole(e.target.value as AppRole)}>
            {INVITABLE.map((r) => <MenuItem key={r} value={r}>{roleLabel[r]}</MenuItem>)}
          </TextField>
          {needsHub && (
            <TextField select label="Hub" value={hubId} onChange={(e) => setHubId(e.target.value)} helperText="The hub manager will be assigned to this hub.">
              {hubs.map((h) => <MenuItem key={h.id} value={h.id}>{h.name} ({h.code})</MenuItem>)}
            </TextField>
          )}
          <TextField label="Why?" value={reason} onChange={(e) => setReason(e.target.value)} multiline minRows={2} required helperText="Another admin will read this before approving." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Saving…' : 'Request invite'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function ApproveInviteDialog({ invite, onClose, onDone }: {
  invite: StaffInvite; onClose: () => void; onDone: () => void
}) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const mismatch = confirm.length > 0 && password !== confirm
  const ready = password.length >= 8 && password === confirm

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.functions.invoke('provision-staff-account', {
      body: { invite_id: invite.id, password },
    })
    setBusy(false)
    if (e) {
      // Functions invoke returns a generic error for non-2xx; try to surface body message.
      // On a non-2xx reply `data` is empty; the function's message is in the response.
      const response = (e as { context?: Response }).context
      const reply = await response?.json?.().catch(() => null) as { error?: string } | null | undefined
      const msg = reply?.error
      return setError(msg || e.message || 'Could not provision the account')
    }
    const body = data as { error?: string; ok?: boolean } | null
    if (body?.error) return setError(body.error)
    setDone(true)
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{done ? 'Staff account created' : 'Approve staff invite?'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {!done ? (
            <>
              <DialogContentText>
                This will create an account for <strong>{invite.full_name || invite.email}</strong> ({invite.email}) as{' '}
                <strong>{roleLabel[invite.role]}</strong>{invite.hub_name ? <> for <strong>{invite.hub_name}</strong></> : null}.
                The staff member will sign in directly with their email and this initial password (no email code).
                Share the password securely.
              </DialogContentText>
              <DialogContentText color="text.secondary">
                Asked by {invite.requested_by_name || 'an admin'}: “{invite.reason}”
              </DialogContentText>
              <TextField
                label="Initial password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoFocus
                helperText="At least 8 characters. The staff member can use this to sign in immediately."
              />
              <TextField
                label="Confirm initial password"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                error={mismatch}
                helperText={mismatch ? 'Passwords do not match' : ' '}
              />
              {error && <Alert severity="error">{error}</Alert>}
            </>
          ) : (
            <Alert severity="success">
              Account created for {invite.email}. They can now sign in with email and the password you set.
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        {!done ? (
          <>
            <Button onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
              {busy ? 'Creating account…' : 'Approve & create account'}
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={onDone}>Done</Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
