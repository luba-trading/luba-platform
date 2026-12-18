import { useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import PrintOutlined from '@mui/icons-material/PrintOutlined'
import { useStatement, monthKey } from '../lib/useStatement'
import { useAuth } from '../auth/AuthProvider'
import { dateOnly, formatKg, formatUGX } from '../lib/format'
import { brand } from '../theme'
import { marketTradeLabel } from '../lib/marketLabels'
import type { JournalEntryType, StatementMoneyRow, StatementStockRow } from '../lib/types'

const entryLabel: Record<JournalEntryType, string> = {
  deposit: 'Money added', withdrawal: 'Withdrawal', trade_buy: 'Bought produce', trade_sell: 'Sold produce',
  fee: 'Fee', farmer_cashout: 'Cash-out', adjustment: 'Adjustment', reversal: 'Reversal',
  storage_charge: 'Storage charge', market_trade: 'Marketplace trade',
}

/** Movement types in the investor's words. Grams are signed as they affect the holding. */
const movementLabel: Record<string, string> = {
  intake: 'Taken in', opening_balance: 'Opening balance', quarantine_release: 'Released from quarantine',
  quarantine_reject: 'Held back as rejected', trade_buy: 'Bought', trade_sell: 'Sold',
  reservation: 'Set aside for collection', collection: 'Collected', storage_loss: 'Lost in storage',
  count_adjustment: 'Correction', reversal: 'Reversal',
  market_buy: 'Bought on the marketplace', market_sell: 'Sold on the marketplace',
}

const monthName = (key: string) =>
  new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${key}-01T00:00:00Z`))

export default function Statement() {
  const { profile } = useAuth()
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const { money, stock, summary, loading, error } = useStatement(month)

  const totalIn = useMemo(() => money.filter((m) => m.amount_ugx > 0).reduce((s, m) => s + m.amount_ugx, 0), [money])
  const totalOut = useMemo(() => money.filter((m) => m.amount_ugx < 0).reduce((s, m) => s - m.amount_ugx, 0), [money])
  const gramsIn = stock.filter((s) => s.grams > 0).reduce((n, s) => n + s.grams, 0)
  const gramsOut = stock.filter((s) => s.grams < 0).reduce((n, s) => n - s.grams, 0)
  const empty = !loading && money.length === 0 && stock.length === 0

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'flex-end' } }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h2" component="h1">Statement</Typography>
          <Typography color="text.secondary">
            {monthName(month)} · {profile?.full_name ?? 'Your account'}
          </Typography>
        </Box>
        <Box data-print="hide" sx={{ display: 'flex', gap: 2 }}>
          <TextField
            label="Month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)}
            size="small" slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: monthKey(new Date()) } }}
            sx={{ width: 190 }}
          />
          <Button startIcon={<PrintOutlined />} variant="outlined" onClick={() => window.print()}>
            Save or print
          </Button>
        </Box>
      </Stack>

      {empty ? (
        <Paper sx={{ p: 3 }}>
          <Typography sx={{ mb: 1 }}>Nothing moved on your account in {monthName(month)}.</Typography>
          <Typography variant="body2" color="text.secondary">
            A statement only lists activity. Try an earlier month, or see everything at once in
            your receipts.
          </Typography>
          <Button component={RouterLink} to="/receipts" size="small" sx={{ mt: 1, ml: -1 }}>
            All receipts
          </Button>
        </Paper>
      ) : (
        <>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' } }}>
            <Paper sx={{ p: 2.5 }}>
              <Typography color="text.secondary">Money in</Typography>
              <Typography variant="h3" component="p" sx={{ color: brand.field }}>{formatUGX(totalIn)}</Typography>
            </Paper>
            <Paper sx={{ p: 2.5 }}>
              <Typography color="text.secondary">Money out</Typography>
              <Typography variant="h3" component="p">{formatUGX(totalOut)}</Typography>
            </Paper>
          </Box>

          {money.length > 0 && (
            <section>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Money</Typography>
              <Paper>
                {money.map((m, i) => <MoneyRow key={m.entry_id} row={m} first={i === 0} />)}
              </Paper>
            </section>
          )}

          {stock.length > 0 && (
            <section>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Produce</Typography>
              <Paper>
                {stock.map((s, i) => <StockRow key={`${s.moved_at}-${s.movement}-${s.commodity}-${i}`} row={s} first={i === 0} />)}
                <Divider />
                <Stack direction="row" spacing={2} sx={{ p: 2 }}>
                  <Typography sx={{ flex: 1 }} color="text.secondary">Net movement</Typography>
                  <Typography sx={{ fontWeight: 700 }}>
                    {gramsIn - gramsOut >= 0 ? '+' : '−'}{formatKg(Math.abs(gramsIn - gramsOut))}
                  </Typography>
                </Stack>
              </Paper>
            </section>
          )}

          {summary && (
            <section>
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Where things stood</Typography>
              <Paper sx={{ p: 2.5 }}>
                <Line label="Wallet balance at the end of the month" value={formatUGX(summary.wallet_ugx)} strong />
                <Line label="Produce held" value={formatKg(summary.held_grams)} />
                {summary.held_cost_ugx > 0 && (
                  <Line label="What that produce cost" value={formatUGX(summary.held_cost_ugx)} />
                )}
                {summary.quarantined_grams > 0 && (
                  <Line label="Under quality review" value={formatKg(summary.quarantined_grams)} />
                )}
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
                  These figures are as at the end of {monthName(month)}, not today. Keep this
                  statement for your records — every reference on it is one we can trace.
                </Typography>
              </Paper>
            </section>
          )}
        </>
      )}
    </Stack>
  )
}

function MoneyRow({ row: m, first }: { row: StatementMoneyRow; first: boolean }) {
  const positive = m.amount_ugx > 0
  return (
    <Box>
      {!first && <Divider />}
      <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'flex-start' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 600 }}>{m.entry_type === 'market_trade' ? marketTradeLabel(m.amount_ugx) : (entryLabel[m.entry_type] ?? 'Transaction')}</Typography>
          <Typography variant="body2" color="text.secondary">
            {dateOnly(m.posted_at)} · {m.receipt_ref}
            {m.memo ? ` · ${m.memo}` : ''}
          </Typography>
        </Box>
        <Typography sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: positive ? brand.field : 'text.primary' }}>
          {positive ? '+' : '−'}{formatUGX(Math.abs(m.amount_ugx))}
        </Typography>
      </Stack>
    </Box>
  )
}

function StockRow({ row: s, first }: { row: StatementStockRow; first: boolean }) {
  const negative = s.grams < 0
  return (
    <Box>
      {!first && <Divider />}
      <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'flex-start' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 600 }}>{movementLabel[s.movement] ?? s.movement}</Typography>
          <Typography variant="body2" color="text.secondary">
            {dateOnly(s.moved_at)} · {s.commodity}
          </Typography>
        </Box>
        <Typography sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: negative ? 'text.primary' : brand.field }}>
          {negative ? '−' : '+'}{formatKg(Math.abs(s.grams))}
        </Typography>
      </Stack>
    </Box>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between', py: 0.5, flexWrap: 'wrap' }}>
      <Typography color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: strong ? 700 : 400 }}>{value}</Typography>
    </Stack>
  )
}
