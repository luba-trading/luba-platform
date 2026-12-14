import { useEffect, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { formatKg, formatUGX } from '../../../lib/format'
import type { ExecutiveSummaryRow } from '../../../lib/types'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

export function ExecutiveSummary() {
  const { from, to, valid, picker } = useRange()
  const [row, setRow] = useState<ExecutiveSummaryRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_executive_summary', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRow(((data ?? []) as ExecutiveSummaryRow[])[0] ?? null)
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => {
    if (!row) return
    downloadCsv(`luba-executive-summary-${from}-to-${to}.csv`, [
      ['Metric', 'Value'],
      ['Period from', row.period_from], ['Period to', row.period_to],
      ['Total investors', row.total_investors], ['New investors (period)', row.new_investors],
      ['KYC pending (now)', row.kyc_pending], ['KYC approved (period)', row.kyc_approved],
      ['Deposits approved (count)', row.deposits_approved_count], ['Deposits approved (UGX)', row.deposits_approved_ugx],
      ['Withdrawals paid (count)', row.withdrawals_paid_count], ['Withdrawals paid (UGX)', row.withdrawals_paid_ugx],
      ['Trades executed', row.trades_count], ['Buy volume (kg)', row.trade_buy_grams / 1000],
      ['Sell volume (kg)', row.trade_sell_grams / 1000], ['Trade gross (UGX)', row.trade_gross_ugx],
      ['Trade fees (UGX)', row.trade_fees_ugx], ['Total revenue (UGX)', row.revenue_ugx],
      ['Inventory on hand (kg)', row.inventory_grams / 1000], ['Active commodities', row.active_commodities], ['Active hubs', row.active_hubs],
    ])
  }

  const cards = row ? [
    { label: 'Total investors', value: String(row.total_investors), note: `${row.new_investors} new in period` },
    { label: 'KYC', value: String(row.kyc_approved), note: `${row.kyc_pending} pending now` },
    { label: 'Deposits approved', value: formatUGX(row.deposits_approved_ugx), note: `${row.deposits_approved_count} deposits` },
    { label: 'Withdrawals paid', value: formatUGX(row.withdrawals_paid_ugx), note: `${row.withdrawals_paid_count} payouts` },
    { label: 'Trades executed', value: String(row.trades_count), note: `${formatKg(row.trade_buy_grams)} bought / ${formatKg(row.trade_sell_grams)} sold` },
    { label: 'Trade value / fees', value: formatUGX(row.trade_gross_ugx), note: `${formatUGX(row.trade_fees_ugx)} fees` },
    { label: 'Total revenue', value: formatUGX(row.revenue_ugx), note: 'Fees + storage charges (net of reversals)' },
    { label: 'Inventory on hand', value: formatKg(row.inventory_grams), note: `${row.active_hubs} hubs, ${row.active_commodities} active commodities` },
  ] : []

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={!row}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Executive/funder summary for the selected period. Figures are read-only and derived from ledgers and platform records.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {row && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1fr 1fr 1fr 1fr' } }}>
          {cards.map((c) => (
            <Paper key={c.label} sx={{ p: 2 }}>
              <Typography variant="body2" color="text.secondary">{c.label}</Typography>
              <Typography variant="h5" component="p" sx={{ mt: 0.5 }}>{c.value}</Typography>
              <Typography variant="caption" color="text.secondary">{c.note}</Typography>
            </Paper>
          ))}
        </Box>
      )}
    </Stack>
  )
}
