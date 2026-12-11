import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Collapse, Divider, LinearProgress, Paper, Stack, Typography,
} from '@mui/material'
import { usePortfolio } from '../lib/usePortfolio'
import { formatKg, formatUGX } from '../lib/format'
import { brand } from '../theme'
import type { PortfolioRow } from '../lib/types'

/**
 * A percentage gain/loss, or null when it cannot be computed honestly.
 *
 * Cost basis of zero is not a 0% return: it means the grams being held carry no
 * recorded cost (stock bought before cost basis existed, or a lot that lost all
 * of its cost to storage loss while keeping a floor of grams). Showing a number
 * there would invent a profit, so the screen says "not recorded" instead.
 */
const pct = (pnl: number, cost: number) => (cost > 0 ? (pnl / cost) * 100 : null)

const pctText = (v: number | null) =>
  v === null ? null : `${v >= 0 ? '+' : '−'}${Math.abs(v).toLocaleString('en-UG', { maximumFractionDigits: 1 })}%`

const signed = (v: number) => `${v >= 0 ? '+' : '−'}${formatUGX(Math.abs(v))}`

export default function Portfolio() {
  const { rows, loading, error } = usePortfolio()

  const held = rows.filter((r) => r.held_grams > 0)
  const cost = sum(rows, (r) => r.cost_basis_ugx)
  const value = sum(rows, (r) => r.market_value_ugx)
  const unrealised = sum(rows, (r) => r.unrealised_pnl_ugx)
  const realised = sum(rows, (r) => r.realised_pnl_ugx)
  const storage = sum(rows, (r) => r.storage_cost_ugx)
  const uncosted = held.some((r) => r.cost_basis_ugx === 0)

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Typography variant="h2" component="h1">Your portfolio</Typography>
        <Typography color="text.secondary">
          What you hold, what it cost you, and what it would be worth at today’s price.
        </Typography>
      </Box>

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Cost of what you hold</Typography>
          <Typography variant="h2" component="p">{formatUGX(cost)}</Typography>
          <Typography variant="body2" color="text.secondary">
            Worth {formatUGX(value)} at today’s sell price
          </Typography>
        </Paper>
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Gain if you sold today</Typography>
          <Typography variant="h2" component="p" sx={{ color: unrealised >= 0 ? brand.field : 'error.main' }}>
            {signed(unrealised)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {pctText(pct(unrealised, cost)) ?? 'Not on paper yet'} · before fees, and only if the price holds
          </Typography>
        </Paper>
      </Box>

      <Alert severity="info">
        This gain is on paper. It becomes real only when you sell, and only the money in your wallet can be withdrawn.
      </Alert>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>By commodity</Typography>
        {held.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography sx={{ mb: 2 }}>You don’t hold any produce. Once you buy, your cost and your gain appear here.</Typography>
            <Button component={RouterLink} to="/market" variant="contained">Go to the market</Button>
          </Paper>
        ) : (
          <Paper>
            {held.map((r, i) => <Commodity key={r.commodity_id} row={r} first={i === 0} />)}
          </Paper>
        )}
      </section>

      {(realised !== 0 || storage > 0) && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Already banked</Typography>
          <Paper sx={{ p: 2.5 }}>
            <Line label="Received from sales, after fees" value={formatUGX(sum(rows, (r) => r.realised_sale_ugx))} />
            <Line label="Profit on those sales and on stock lost" value={signed(realised)} strong />
            {storage > 0 && <Line label="Storage charged so far" value={formatUGX(storage)} />}
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              The money you received is already in your wallet — it is not profit, because the produce
              cost you something. Profit is what you received, minus what that produce cost, minus
              stock written off as storage loss. Storage charges still to be billed are shown separately.
            </Typography>
          </Paper>
        </section>
      )}

      {uncosted && (
        <Alert severity="warning">
          Some of your stock has no recorded purchase cost — it was bought before we started tracking cost.
          Its gain cannot be worked out, so it is shown as “cost not recorded” rather than as profit.
        </Alert>
      )}

      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Button component={RouterLink} to="/buyback" variant="contained">Sell back to Luba</Button>
        <Button component={RouterLink} to="/marketplace" variant="outlined">Sell to another investor</Button>
        <Button component={RouterLink} to="/wallet" variant="outlined">See wallet and receipts</Button>
      </Stack>
    </Stack>
  )
}

function Commodity({ row: r, first }: { row: PortfolioRow; first: boolean }) {
  const [open, setOpen] = useState(false)
  const gain = r.unrealised_pnl_ugx
  const change = pct(gain, r.cost_basis_ugx)
  const costPerKg = r.held_grams > 0 ? (r.cost_basis_ugx / r.held_grams) * 1000 : 0
  const pricePerKg = r.held_grams > 0 ? (r.market_value_ugx / r.held_grams) * 1000 : 0

  return (
    <Box>
      {!first && <Divider />}
      <Box
        sx={{ p: 2, cursor: 'pointer' }} role="button" tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setOpen((v) => !v) }}
        aria-expanded={open}
      >
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography sx={{ fontWeight: 600 }}>{r.commodity_name}</Typography>
            <Typography variant="body2" color="text.secondary">
              {formatKg(r.held_grams)} held
              {r.quarantined_grams > 0 ? ` · ${formatKg(r.quarantined_grams)} in quarantine` : ''}
            </Typography>
          </Box>
          <Box sx={{ textAlign: 'right' }}>
            <Typography sx={{ fontWeight: 600, color: gain >= 0 ? brand.field : 'error.main' }}>
              {r.cost_basis_ugx === 0 ? 'Cost not recorded' : signed(gain)}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {change === null ? formatUGX(r.market_value_ugx) : pctText(change)}
            </Typography>
          </Box>
        </Stack>

        <Collapse in={open}>
          <Stack spacing={1} sx={{ pt: 2 }}>
            <Line label="You paid" value={r.cost_basis_ugx === 0 ? '—' : formatUGX(r.cost_basis_ugx)} />
            <Line
              label="Cost per kg"
              value={costPerKg > 0 ? formatUGX(Math.round(costPerKg)) : '—'}
            />
            <Line label="Worth today" value={formatUGX(r.market_value_ugx)} />
            <Line label="Price per kg today" value={pricePerKg > 0 ? formatUGX(Math.round(pricePerKg)) : '—'} />
            {r.storage_cost_ugx > 0 && (
              <Line label="Storage charged" value={formatUGX(r.storage_cost_ugx)} />
            )}
            {r.realised_sale_ugx > 0 && (
              <Line label="Received from past sales" value={formatUGX(r.realised_sale_ugx)} />
            )}
            {r.quarantined_grams > 0 && (
              <Chip
                size="small" color="warning" sx={{ alignSelf: 'flex-start' }}
                label={`${formatKg(r.quarantined_grams)} under quality review — not counted in the value above`}
              />
            )}
          </Stack>
        </Collapse>
      </Box>
    </Box>
  )
}

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
      <Typography color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: strong ? 700 : 400 }}>{value}</Typography>
    </Stack>
  )
}

const sum = (rows: PortfolioRow[], pick: (r: PortfolioRow) => number) => rows.reduce((s, r) => s + pick(r), 0)
