import { useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutlineOutlined'
import ArrowForward from '@mui/icons-material/ArrowForward'
import { supabase } from '../../lib/supabase'
import { formatKg, formatUGX } from '../../lib/format'
import { brand } from '../../theme'
import type { ExecutiveSummaryRow } from '../../lib/types'
import { useAdminCounts } from './useAdminCounts'

/** The queues admins work through, most money-sensitive first. */
const queues = [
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
] as const

const toneColor = { error: 'error.main', warning: 'warning.main', info: 'info.main' } as const

const isoDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const PERIOD_DAYS = 30

/** A big number with a small label: the shape every dashboard card shares. */
function Stat({ label, value, note, accent }: { label: string; value: string; note?: string; accent?: string }) {
  return (
    <Paper sx={{ p: 2.5, borderTop: `4px solid ${accent ?? brand.leaf}` }}>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography variant="h2" component="p" sx={{ fontSize: { xs: '1.5rem', sm: '1.8rem' }, mt: 0.5 }}>{value}</Typography>
      {note && <Typography variant="caption" color="text.secondary">{note}</Typography>}
    </Paper>
  )
}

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

  const waiting = queues.filter((q) => (counts[q.to] ?? 0) > 0)
  const total = waiting.reduce((n, q) => n + (counts[q.to] ?? 0), 0)
  const bought = summary?.trade_buy_grams ?? 0
  const sold = summary?.trade_sell_grams ?? 0
  const traded = bought + sold

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <section>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mb: 1.5 }}>
          <Typography variant="h3" component="h2">Needs your attention</Typography>
          {total > 0 && <Chip size="small" color="error" label={`${total} waiting`} />}
        </Stack>
        {waiting.length === 0 ? (
          <Paper sx={{ p: 3, display: 'flex', gap: 2, alignItems: 'center' }}>
            <CheckCircleOutline color="success" fontSize="large" />
            <Box>
              <Typography sx={{ fontWeight: 600 }}>You’re all caught up</Typography>
              <Typography variant="body2" color="text.secondary">Nothing is waiting on an admin right now.</Typography>
            </Box>
          </Paper>
        ) : (
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            {waiting.map((q) => (
              <Paper key={q.to} component={RouterLink} to={q.to}
                sx={{
                  p: 2, display: 'flex', alignItems: 'center', gap: 2, textDecoration: 'none', color: 'inherit',
                  borderLeft: '4px solid', borderLeftColor: toneColor[q.tone],
                  '&:hover': { bgcolor: 'action.hover' },
                }}>
                <Typography variant="h2" component="span" sx={{ fontSize: '1.8rem', minWidth: 40, color: toneColor[q.tone] }}>
                  {counts[q.to]}
                </Typography>
                <Typography sx={{ flex: 1, fontWeight: 600 }}>{q.label}</Typography>
                <ArrowForward fontSize="small" color="action" />
              </Paper>
            ))}
          </Box>
        )}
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
              <Box sx={{ display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', bgcolor: 'action.hover' }}
                role="img" aria-label={`Investors bought ${formatKg(bought)} and sold ${formatKg(sold)}`}>
                <Box sx={{ width: traded ? `${(bought / traded) * 100}%` : 0, bgcolor: brand.leaf }} />
                <Box sx={{ width: traded ? `${(sold / traded) * 100}%` : 0, bgcolor: brand.maize }} />
              </Box>
              <Stack direction="row" sx={{ justifyContent: 'space-between', mt: 0.75 }}>
                <Typography variant="caption" sx={{ color: brand.leaf, fontWeight: 600 }}>Bought {formatKg(bought)}</Typography>
                <Typography variant="caption" sx={{ color: brand.soil, fontWeight: 600 }}>Sold {formatKg(sold)}</Typography>
              </Stack>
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
