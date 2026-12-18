import { useMemo, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Divider, LinearProgress, Paper, Snackbar, Stack, TextField, Typography,
} from '@mui/material'
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined'
import { useReceipts } from '../lib/usePortfolio'
import { dateTime, formatUGX } from '../lib/format'
import { brand } from '../theme'
import { marketTradeLabel } from '../lib/marketLabels'
import type { JournalEntryType, Receipt } from '../lib/types'

const entryLabel: Record<JournalEntryType, string> = {
  deposit: 'Money added', withdrawal: 'Withdrawal', trade_buy: 'Bought produce', trade_sell: 'Sold produce',
  fee: 'Fee', farmer_cashout: 'Cash-out', adjustment: 'Adjustment', reversal: 'Reversal',
  storage_charge: 'Storage charge', market_trade: 'Marketplace trade',
}


const labelFor = (r: Receipt) =>
  r.entry_type === 'market_trade' ? marketTradeLabel(r.amount_ugx) : (entryLabel[r.entry_type] ?? 'Transaction')

/** What the reference on each row is for, in the investor's words. */
const hint = 'Every reference below is yours. Quote it in a call or a message and we can find the exact transaction.'

export default function Receipts() {
  const { rows, loading, error } = useReceipts()
  const [query, setQuery] = useState('')
  const [copied, setCopied] = useState<string | null>(null)

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return rows
    // A word has no digits, and every amount "includes" an empty string, so the amount
    // is only compared when the search has digits in it.
    const digits = q.replace(/[^0-9]/g, '')
    return rows.filter((r) =>
      r.receipt_ref.toLowerCase().includes(q) ||
      (r.memo ?? '').toLowerCase().includes(q) ||
      labelFor(r).toLowerCase().includes(q) ||
      (digits !== '' && String(Math.abs(r.amount_ugx)).includes(digits)))
  }, [rows, query])

  const totalIn = rows.filter((r) => r.amount_ugx > 0).reduce((s, r) => s + r.amount_ugx, 0)
  const totalOut = rows.filter((r) => r.amount_ugx < 0).reduce((s, r) => s - r.amount_ugx, 0)

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'flex-start' } }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h2" component="h1">Receipts</Typography>
          <Typography color="text.secondary">{hint}</Typography>
        </Box>
        <Button component={RouterLink} to="/statement" variant="outlined" size="small">
          Monthly statement
        </Button>
      </Stack>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Money in</Typography>
          <Typography variant="h3" component="p" sx={{ color: brand.field }}>{formatUGX(totalIn)}</Typography>
        </Paper>
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Money out</Typography>
          <Typography variant="h3" component="p">{formatUGX(totalOut)}</Typography>
        </Paper>
      </Box>

      <TextField
        label="Find a receipt" placeholder="Reference, amount or description" value={query}
        onChange={(e) => setQuery(e.target.value)} size="small"
        helperText={`${shown.length} of ${rows.length} receipts`}
      />

      {rows.length === 0 && !loading ? (
        <Paper sx={{ p: 3 }}>
          <Typography sx={{ mb: 2 }}>No money has moved on your account yet.</Typography>
          <Button component={RouterLink} to="/wallet" variant="contained">Add money</Button>
        </Paper>
      ) : (
        <Paper>
          {shown.map((r, i) => <Row key={r.receipt_ref} receipt={r} first={i === 0} onCopy={setCopied} />)}
          {shown.length === 0 && (
            <Typography color="text.secondary" sx={{ p: 2 }}>No receipt matches “{query}”.</Typography>
          )}
        </Paper>
      )}

      <Typography variant="body2" color="text.secondary">
        A reference is derived from the ledger entry itself, so it can never disagree with the books.
        Money that is only on paper — a rise in the market price, a harvest still in the hub — never appears here.
      </Typography>

      <Snackbar
        open={copied !== null} autoHideDuration={2500} onClose={() => setCopied(null)}
        message={`Copied ${copied ?? ''}`} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      />
    </Stack>
  )
}

function Row({ receipt: r, first, onCopy }: {
  receipt: Receipt; first: boolean; onCopy: (ref: string) => void
}) {
  const positive = r.amount_ugx > 0

  /**
   * Copying is what this screen is for: the reference is useless if the investor
   * has to retype sixteen characters to quote it. Clipboard access is missing on
   * old WebViews and on plain http, so a failure says so rather than doing
   * nothing — the reference stays on screen to read out.
   */
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(r.receipt_ref)
      onCopy(r.receipt_ref)
    } catch {
      onCopy('failed — read it off the screen')
    }
  }

  return (
    <Box>
      {!first && <Divider />}
      <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'flex-start' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography sx={{ fontWeight: 600 }}>{labelFor(r)}</Typography>
            <Chip
              size="small" variant="outlined" onClick={() => void copy()}
              icon={<ContentCopyOutlined sx={{ fontSize: 14 }} />}
              label={r.receipt_ref} title="Copy this reference"
              sx={{ fontFamily: 'ui-monospace, monospace', letterSpacing: '0.02em' }}
            />
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {dateTime(r.posted_at)}
            {r.memo ? ` · ${r.memo}` : ''}
          </Typography>
        </Box>
        <Typography
          sx={{ fontWeight: 700, whiteSpace: 'nowrap', color: positive ? brand.field : 'text.primary' }}
        >
          {positive ? '+' : '−'}{formatUGX(Math.abs(r.amount_ugx))}
        </Typography>
      </Stack>
    </Box>
  )
}
