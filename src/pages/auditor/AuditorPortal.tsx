import { Alert, Box, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { formatKg, formatUGX } from '../../lib/format'
import { brand } from '../../theme'
import { SplitBar, Stat } from '../../components/dashboard'
import { useExecutiveSummary } from '../../lib/useExecutiveSummary'
import Reports from '../admin/Reports'
import AuditTrail from '../../components/AuditTrail'

const PERIOD_DAYS = 30

/**
 * Read-only portal for auditors/regulators (proposal §3).
 * Uses the same report views as admin, but is reachable without platform_admin role.
 * All underlying RPCs are read-only and gated to can_read_all() (admin/auditor).
 */
export default function AuditorPortal() {
  const { summary, loading, error } = useExecutiveSummary(PERIOD_DAYS)
  const bought = summary?.trade_buy_grams ?? 0
  const sold = summary?.trade_sell_grams ?? 0

  return (
    <Stack spacing={3}>
      <Box>
        <Typography variant="h3" component="h1">Auditor portal</Typography>
        <Typography variant="body2" color="text.secondary">
          Read-only access to platform reports, transaction and stock movement logs, farmer settlements, KYC audit trail, notification dispatch records, and executive summaries.
        </Typography>
      </Box>
      <Alert severity="info">
        You have read-only access. No records can be modified from this portal. Exports are CSV files for regulatory review.
      </Alert>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Last {PERIOD_DAYS} days at a glance</Typography>
        {loading && <LinearProgress />}
        {error && <Alert severity="error">{error}</Alert>}
        {summary && (
          <Stack spacing={2}>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: '1fr 1fr 1fr 1fr' } }}>
              <Stat label="Revenue" value={formatUGX(summary.revenue_ugx)} accent={brand.maize} />
              <Stat label="Deposits approved" value={formatUGX(summary.deposits_approved_ugx)} note={`${summary.deposits_approved_count} deposits`} />
              <Stat label="Withdrawals paid" value={formatUGX(summary.withdrawals_paid_ugx)} note={`${summary.withdrawals_paid_count} payouts`} />
              <Stat label="Stock on hand" value={formatKg(summary.inventory_grams)} note={`${summary.active_hubs} hubs`} accent={brand.field} />
            </Box>
            <Paper sx={{ p: 2.5 }}>
              <Typography sx={{ fontWeight: 600, mb: 1 }}>
                Trading · {summary.trades_count} trades · {formatUGX(summary.trade_gross_ugx)}
              </Typography>
              <SplitBar left={bought} right={sold}
                leftLabel={`Bought ${formatKg(bought)}`} rightLabel={`Sold ${formatKg(sold)}`}
                ariaLabel={`Investors bought ${formatKg(bought)} and sold ${formatKg(sold)}`} />
            </Paper>
          </Stack>
        )}
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Reports</Typography>
        <Reports />
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Audit trail</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Every change the platform recorded: who made it, when, and what it was before and after.
        </Typography>
        <AuditTrail />
      </section>
    </Stack>
  )
}
