import { useState } from 'react'
import { Alert, Box, Button, Chip, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { useWallet } from '../lib/useWallet'
import { brand } from '../theme'
import { useAuth } from '../auth/AuthProvider'
import { supabase } from '../lib/supabase'
import { formatUGX, withdrawalDestination } from '../lib/format'
import DepositDialog from './DepositDialog'
import WithdrawDialog from './WithdrawDialog'
import type { DepositStatus, JournalEntryType, WithdrawalStatus } from '../lib/types'

const entryLabel: Record<JournalEntryType, string> = {
  deposit: 'Deposit', withdrawal: 'Withdrawal', trade_buy: 'Bought produce', trade_sell: 'Sold produce',
  fee: 'Fee', farmer_cashout: 'Cash-out', adjustment: 'Adjustment', reversal: 'Reversal',
}

const statusChip: Record<DepositStatus, { label: string; color: 'warning' | 'success' | 'error' }> = {
  pending: { label: 'Awaiting confirmation', color: 'warning' },
  approved: { label: 'Credited', color: 'success' },
  rejected: { label: 'Not accepted', color: 'error' },
}

const withdrawalChip: Partial<Record<WithdrawalStatus, { label: string; color: 'warning' | 'info' | 'error' }>> = {
  pending: { label: 'Awaiting approval', color: 'warning' },
  approved: { label: 'Being paid out', color: 'info' },
  rejected: { label: 'Not approved', color: 'error' },
  failed: { label: 'Payout failed', color: 'error' },
}

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })

export default function Wallet() {
  const { balance, lines, requests, withdrawals, settings, loading, error, reload } = useWallet()
  const { profile } = useAuth()
  const [depositing, setDepositing] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const openRequests = requests.filter((r) => r.status !== 'approved')
  // Paid ones show in Transactions; cancelled ones were the investor's own choice.
  const shownWithdrawals = withdrawals.filter((w) => w.status !== 'paid' && w.status !== 'cancelled')
  const verified = profile?.kyc_status === 'approved'
  const canWithdraw = verified && !!settings?.withdrawals_enabled && balance > (settings?.withdrawal_fee_ugx ?? 0)

  const cancel = async (id: string) => {
    setCancelError(null)
    const { error: e } = await supabase.rpc('cancel_withdrawal', { _request_id: id })
    if (e) setCancelError(e.message)
    void reload()
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Paper sx={{ p: 2.5 }}>
        <Typography color="text.secondary">Wallet balance</Typography>
        <Typography variant="h2" component="p" sx={{ mb: 2 }}>{formatUGX(balance)}</Typography>
        <Stack direction="row" spacing={1}>
          <Button variant="contained" onClick={() => setDepositing(true)}>Add money</Button>
          <Button variant="outlined" onClick={() => setWithdrawing(true)} disabled={!canWithdraw}>Withdraw</Button>
        </Stack>
        {!verified && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Withdrawals open once your identity is verified.
          </Typography>
        )}
        {verified && settings && !settings.withdrawals_enabled && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Withdrawals are paused for now.</Typography>
        )}
      </Paper>

      {shownWithdrawals.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your withdrawals</Typography>
          {cancelError && <Alert severity="error" sx={{ mb: 1.5 }}>{cancelError}</Alert>}
          <Paper>
            {shownWithdrawals.map((w, i) => {
              const chip = withdrawalChip[w.status]
              return (
                <Box key={w.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{formatUGX(w.amount_ugx)}</Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {withdrawalDestination(w)} · {dateTime.format(new Date(w.created_at))}
                      </Typography>
                      {(w.status === 'rejected' || w.status === 'failed') && w.decision_note && (
                        <Typography variant="body2" color="error">{w.decision_note} The money is back in your wallet.</Typography>
                      )}
                      {w.status === 'pending' && (
                        <Button size="small" sx={{ ml: -1 }} onClick={() => void cancel(w.id)}>Cancel request</Button>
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

      {openRequests.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your deposit requests</Typography>
          <Paper>
            {openRequests.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{formatUGX(r.amount_ugx)}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      Ref {r.bank_reference} · {dateTime.format(new Date(r.created_at))}
                    </Typography>
                    {r.status === 'rejected' && r.review_note && (
                      <Typography variant="body2" color="error">{r.review_note}</Typography>
                    )}
                  </Box>
                  <Chip size="small" label={statusChip[r.status].label} color={statusChip[r.status].color} />
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Transactions</Typography>
        {lines.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No transactions yet.</Typography></Paper>
        ) : (
          <Paper>
            {lines.map((l, i) => {
              const amount = l.credit - l.debit
              const entry = l.journal_entries
              return (
                <Box key={l.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{entry ? entryLabel[entry.entry_type] : 'Transaction'}</Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {entry ? dateTime.format(new Date(entry.created_at)) : ''}
                        {entry?.memo ? ` · ${entry.memo}` : ''}
                      </Typography>
                    </Box>
                    <Typography sx={{ fontWeight: 600, color: amount >= 0 ? brand.field : 'error.main' }}>
                      {amount >= 0 ? '+' : '−'}{formatUGX(Math.abs(amount))}
                    </Typography>
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>

      {withdrawing && settings && (
        <WithdrawDialog balance={balance} settings={settings}
          onClose={() => setWithdrawing(false)} onDone={() => void reload()} />
      )}
      {depositing && <DepositDialog open onClose={() => setDepositing(false)} onDone={() => void reload()} />}
    </Stack>
  )
}
