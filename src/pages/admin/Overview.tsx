import { useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatKg, formatUGX } from '../../lib/format'
import { brand } from '../../theme'
import type { ExecutiveSummaryRow } from '../../lib/types'
import { AttentionList, SplitBar, Stat, type AttentionItem } from '../../components/dashboard'
import { useAdminCounts } from './useAdminCounts'

/** The queues admins work through, most money-sensitive first. */
const queues: Omit<AttentionItem, 'count'>[] = [
  { to: '/admin/withdrawals', label: 'Withdrawals to approve or pay', tone: 'error' },
  { to: '/admin/deposits', label: 'Bank deposits to review', tone: 'error' },
  { to: '/admin/farmers', label: 'Farmer payouts and disbursements', tone: 'error' },
  { to: '/admin/kyc', label: 'Identity checks waiting', tone: 'warning' },
  { to: '/admin/collections', label: 'Collections to approve', tone: 'warning' },
  { to: '/admin/buyback', label: 'Buy-back requests open', tone: 'warning' },
  { to: '/admin/bulk-offers', label: 'Bulk offers to review', tone: 'warning' },
  { to: '/admin/transfers', label: 'Hub transfers requested', tone: 'info' },
  { to: '/admin/roles', label: 'Role change requests', tone: 'info' },
  { to: '/admin/quarantine', label: 'Lots in quarantine', tone: 'info' },
]

const isoDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const PERIOD_DAYS = 30

export default function Overview() {
  const counts = useAdminCounts('overview')
  const [summary, setSummary] = useState<ExecutiveSummaryRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const to = new Date()
    const from = new Date(to.getTime() - (PERIOD_DAYS - 1) * 86_400_000)
    void supabase.rpc('report_executive_summary', { _from: isoDay(from), _to: isoDay(to) })
      .then(({ data, error: e }) => {
        if (!active) return
        setError(e?.message ?? null)
        setSummary(((data ?? []) as ExecutiveSummaryRow[])[0] ?? null)
        setLoading(false)
      })
    return () => { active = false }
  }, [])

  const items = queues.map((q) => ({ ...q, count: counts[q.to] ?? 0 }))
  const total = items.reduce((n, q) => n + q.count, 0)
  const bought = summary?.trade_buy_grams ?? 0
  const sold = summary?.trade_sell_grams ?? 0

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <section>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mb: 1.5 }}>
          <Typography variant="h3" component="h2">Needs your attention</Typography>
          {total > 0 && <Chip size="small" color="error" label={`${total} waiting`} />}
        </Stack>
        <AttentionList items={items} caughtUp="Nothing is waiting on an admin right now." />
      </section>

      <section>
        <Stack direction="row" sx={{ alignItems: 'center', mb: 1.5 }}>
          <Typography variant="h3" component="h2" sx={{ flex: 1 }}>Last {PERIOD_DAYS} days</Typography>
          <Button component={RouterLink} to="/admin/reports" size="small">Full reports</Button>
        </Stack>
        {summary && (
          <Stack spacing={2}>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: '1fr 1fr 1fr 1fr' } }}>
              <Stat label="Revenue" value={formatUGX(summary.revenue_ugx)} note="Fees and storage, net of reversals" accent={brand.maize} />
              <Stat label="Deposits approved" value={formatUGX(summary.deposits_approved_ugx)} note={`${summary.deposits_approved_count} deposits`} />
              <Stat label="Withdrawals paid" value={formatUGX(summary.withdrawals_paid_ugx)} note={`${summary.withdrawals_paid_count} payouts`} />
              <Stat label="Stock on hand" value={formatKg(summary.inventory_grams)} note={`${summary.active_hubs} hubs · ${summary.active_commodities} commodities`} accent={brand.field} />
            </Box>
            <Paper sx={{ p: 2.5 }}>
              <Stack direction="row" sx={{ alignItems: 'baseline', gap: 1, mb: 1 }}>
                <Typography sx={{ fontWeight: 600, flex: 1 }}>Trading</Typography>
                <Typography variant="body2" color="text.secondary">
                  {summary.trades_count} trades · {formatUGX(summary.trade_gross_ugx)} · {formatUGX(summary.trade_fees_ugx)} fees
                </Typography>
              </Stack>
              <SplitBar left={bought} right={sold}
                leftLabel={`Bought ${formatKg(bought)}`} rightLabel={`Sold ${formatKg(sold)}`}
                ariaLabel={`Investors bought ${formatKg(bought)} and sold ${formatKg(sold)}`} />
            </Paper>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: '1fr 1fr 1fr 1fr' } }}>
              <Stat label="Investors" value={String(summary.total_investors)} note={`${summary.new_investors} new`} />
              <Stat label="Identity approved" value={String(summary.kyc_approved)} note={`${summary.kyc_pending} pending now`} />
            </Box>
          </Stack>
        )}
      </section>
    </Stack>
  )
}
