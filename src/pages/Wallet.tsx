import { useState } from 'react'
import { Alert, Box, Button, Chip, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { useWallet } from '../lib/useWallet'
import { formatUGX } from '../lib/format'
import { brand } from '../theme'
import DepositDialog from './DepositDialog'
import type { DepositStatus, JournalEntryType } from '../lib/types'

const entryLabel: Record<JournalEntryType, string> = {
  deposit: 'Deposit', withdrawal: 'Withdrawal', trade_buy: 'Bought produce', trade_sell: 'Sold produce',
  fee: 'Fee', farmer_cashout: 'Cash-out', adjustment: 'Adjustment', reversal: 'Reversal',
}

const statusChip: Record<DepositStatus, { label: string; color: 'warning' | 'success' | 'error' }> = {
  pending: { label: 'Awaiting confirmation', color: 'warning' },
  approved: { label: 'Credited', color: 'success' },
  rejected: { label: 'Not accepted', color: 'error' },
}

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })

export default function Wallet() {
  const { balance, lines, requests, loading, error, reload } = useWallet()
  const [depositing, setDepositing] = useState(false)
  const openRequests = requests.filter((r) => r.status !== 'approved')

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Paper sx={{ p: 2.5 }}>
        <Typography color="text.secondary">Wallet balance</Typography>
        <Typography variant="h2" component="p" sx={{ mb: 2 }}>{formatUGX(balance)}</Typography>
        <Button variant="contained" onClick={() => setDepositing(true)}>Add money</Button>
      </Paper>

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

      {depositing && <DepositDialog open onClose={() => setDepositing(false)} onDone={() => void reload()} />}
    </Stack>
  )
}
