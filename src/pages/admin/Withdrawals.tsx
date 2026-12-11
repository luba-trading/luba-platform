import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { formatUGX, withdrawalDestination } from '../../lib/format'
import type { AdminWithdrawal, WithdrawalStatus } from '../../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })
const RECENT_LIMIT = 20

const SELECT =
  'id, amount_ugx, fee_ugx, method, momo_network, momo_number, bank_name, bank_account_name, bank_account_number, ' +
  'status, needs_second_approval, first_approved_by, second_approved_by, decision_note, payout_reference, created_at, decided_at, ' +
  'investor:profiles!investor_id(full_name, email, phone), first_approver:profiles!first_approved_by(full_name, email, phone)'

const closedChip: Partial<Record<WithdrawalStatus, { label: string; color: 'success' | 'error' | 'default' }>> = {
  paid: { label: 'Paid', color: 'success' },
  rejected: { label: 'Rejected', color: 'error' },
  failed: { label: 'Failed', color: 'error' },
  cancelled: { label: 'Cancelled', color: 'default' },
}

type Action = 'approve' | 'reject' | 'paid' | 'failed'

async function loadWithdrawals() {
  const [o, r] = await Promise.all([
    supabase.from('withdrawal_requests').select(SELECT)
      .in('status', ['pending', 'approved']).order('created_at', { ascending: true }),
    supabase.from('withdrawal_requests').select(SELECT)
      .not('status', 'in', '(pending,approved)').order('decided_at', { ascending: false }).limit(RECENT_LIMIT),
  ])
  return {
    error: (o.error ?? r.error)?.message ?? null,
    open: (o.data ?? []) as unknown as AdminWithdrawal[],
    recent: (r.data ?? []) as unknown as AdminWithdrawal[],
  }
}

const who = (w: AdminWithdrawal) => w.investor?.full_name || w.investor?.email || 'Unknown investor'
const normalise = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z]/g, '')

export default function Withdrawals() {
  const { session } = useAuth()
  const me = session?.user.id
  const [open, setOpen] = useState<AdminWithdrawal[]>([])
  const [recent, setRecent] = useState<AdminWithdrawal[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [acting, setActing] = useState<{ w: AdminWithdrawal; action: Action } | null>(null)

  const apply = (data: Awaited<ReturnType<typeof loadWithdrawals>>) => {
    setError(data.error)
    setOpen(data.open)
    setRecent(data.recent)
    setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadWithdrawals()), [])

  useEffect(() => {
    let active = true
    void loadWithdrawals().then((data) => { if (active) apply(data) })
    return () => { active = false }
  }, [])

  const pending = open.filter((w) => w.status === 'pending')
  const toPay = open.filter((w) => w.status === 'approved')

  const header = (w: AdminWithdrawal) => {
    const nameMismatch = w.method === 'bank' && normalise(w.bank_account_name) !== normalise(w.investor?.full_name)
    return (
      <Box>
        <Typography sx={{ fontWeight: 600 }}>{formatUGX(w.amount_ugx)} · {who(w)}</Typography>
        <Typography variant="body2">{withdrawalDestination(w)}</Typography>
        <Typography variant="body2" color="text.secondary">
          Verified name: {w.investor?.full_name || '—'} · requested {dateTime.format(new Date(w.created_at))}
          {w.fee_ugx > 0 ? ` · fee ${formatUGX(w.fee_ugx)}` : ''}
        </Typography>
        {nameMismatch && <Chip size="small" color="warning" label="Account name differs from verified name" sx={{ mt: 0.5 }} />}
      </Box>
    )
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Withdrawals to approve</Typography>
        {pending.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No withdrawals are waiting for approval.</Typography></Paper>
        ) : (
          <Paper>
            {pending.map((w, i) => {
              const second = w.needs_second_approval && !!w.first_approved_by
              const iApproved = w.first_approved_by === me
              return (
                <Box key={w.id}>
                  {i > 0 && <Divider />}
                  <Stack spacing={1.5} sx={{ p: 2 }}>
                    {header(w)}
                    {w.needs_second_approval && (
                      <Typography variant="body2" color="warning.main">
                        {second
                          ? `First approved by ${w.first_approver?.full_name || w.first_approver?.email}. Needs a second admin.`
                          : 'Large withdrawal: needs approval from two admins.'}
                      </Typography>
                    )}
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Button variant="contained" size="small" disabled={iApproved}
                        onClick={() => setActing({ w, action: 'approve' })}>
                        {iApproved ? 'Waiting for another admin' : second ? 'Give second approval' : 'Approve'}
                      </Button>
                      <Button color="error" size="small" onClick={() => setActing({ w, action: 'reject' })}>Reject</Button>
                    </Stack>
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Approved, to pay out</Typography>
        {toPay.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">Nothing to pay out.</Typography></Paper>
        ) : (
          <Paper>
            {toPay.map((w, i) => (
              <Box key={w.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  {header(w)}
                  {(w.first_approved_by === me || w.second_approved_by === me) && (
                    <Typography variant="body2" color="text.secondary">
                      You approved this one, so another admin needs to record the payout.
                    </Typography>
                  )}
                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Button variant="contained" size="small"
                      disabled={w.first_approved_by === me || w.second_approved_by === me}
                      onClick={() => setActing({ w, action: 'paid' })}>Mark as paid</Button>
                    <Button color="error" size="small"
                      disabled={w.first_approved_by === me || w.second_approved_by === me}
                      onClick={() => setActing({ w, action: 'failed' })}>Payout failed</Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {recent.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recently closed</Typography>
          <Paper>
            {recent.map((w, i) => {
              const chip = closedChip[w.status]
              return (
                <Box key={w.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{formatUGX(w.amount_ugx)} · {who(w)}</Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {withdrawalDestination(w)}
                        {w.decided_at ? ` · ${dateTime.format(new Date(w.decided_at))}` : ''}
                      </Typography>
                      {(w.payout_reference || w.decision_note) && (
                        <Typography variant="body2" color="text.secondary">
                          {[w.payout_reference && `Ref ${w.payout_reference}`, w.decision_note].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </Box>
                    {chip && <Chip size="small" label={chip.label} color={chip.color} />}
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        </section>
      )}

      {acting && (
        <ActionDialog withdrawal={acting.w} action={acting.action} onClose={() => setActing(null)}
          onDone={() => { setActing(null); void reload() }} onStale={() => void reload()} />
      )}
    </Stack>
  )
}

const copy: Record<Action, { title: string; button: string; field: string; required: boolean }> = {
  approve: { title: 'Approve this withdrawal?', button: 'Approve', field: 'Note (optional)', required: false },
  reject: { title: 'Reject this withdrawal?', button: 'Reject and return money', field: 'Reason for rejecting', required: true },
  paid: { title: 'Record the payout', button: 'Mark as paid', field: 'Transaction reference', required: true },
  failed: { title: 'Payout failed?', button: 'Return money to wallet', field: 'What went wrong', required: true },
}

interface DialogProps {
  withdrawal: AdminWithdrawal
  action: Action
  onClose: () => void
  onDone: () => void
  onStale: () => void
}

// Mounted only while open so each decision starts with a clean form.
function ActionDialog({ withdrawal: w, action, onClose, onDone, onStale }: DialogProps) {
  const c = copy[action]
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const explain: Record<Action, string> = {
    approve: `Check that ${withdrawalDestination(w)} belongs to ${who(w)} before approving.`,
    reject: `${formatUGX(w.amount_ugx + w.fee_ugx)} goes back to ${who(w)}’s wallet. They will see your reason.`,
    paid: `Send ${formatUGX(w.amount_ugx)} to ${withdrawalDestination(w)} first, then enter the transaction reference.`,
    failed: `${formatUGX(w.amount_ugx + w.fee_ugx)} goes back to ${who(w)}’s wallet. They will see your reason.`,
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    const value = text.trim() || null
    const { error: e } = action === 'approve' || action === 'reject'
      ? await supabase.rpc('review_withdrawal', { _request_id: w.id, _approve: action === 'approve', _note: value })
      : await supabase.rpc('complete_withdrawal', {
          _request_id: w.id, _paid: action === 'paid',
          _payout_reference: action === 'paid' ? value : null, _note: action === 'failed' ? value : null,
        })
    setBusy(false)
    if (e) {
      if (/already|not approved/i.test(e.message)) onStale()
      return setError(e.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{c.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>{explain[action]} This cannot be undone.</DialogContentText>
          <TextField label={c.field} value={text} onChange={(e) => setText(e.target.value)} autoFocus
            {...(action === 'reject' || action === 'failed' ? { multiline: true, minRows: 2 } : {})} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" color={action === 'reject' || action === 'failed' ? 'error' : 'primary'}
          onClick={() => void submit()} disabled={busy || (c.required && text.trim() === '')}>
          {busy ? 'Saving…' : c.button}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
