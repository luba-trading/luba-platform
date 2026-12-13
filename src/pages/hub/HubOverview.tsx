import { Box, Chip, Paper, Stack, Typography } from '@mui/material'
import { AttentionList, CompositionBar, Stat, type AttentionItem } from '../../components/dashboard'
import { formatKg, formatUGX } from '../../lib/format'
import { brand } from '../../theme'
import type { FarmerPayout, HubCollection, HubPayable, HubTransfer, StockSummaryRow } from '../../lib/types'

/**
 * The top of the hub screen: what is at the hub and what needs doing today, before the
 * long working sections below. Everything is derived from data the screen already loads.
 * `to` values are in-page anchors (`#hub-...`) onto those sections.
 */
export default function HubOverview({ hubId, summary, collections, payables, transfers, payouts }: {
  hubId: string
  summary: StockSummaryRow[]
  collections: HubCollection[]
  payables: HubPayable[]
  transfers: HubTransfer[]
  payouts: FarmerPayout[]
}) {
  const sum = (pick: (r: StockSummaryRow) => boolean) => summary.filter(pick).reduce((n, r) => n + r.grams, 0)
  const total = sum(() => true)
  const quarantined = sum((r) => r.state === 'quarantined')
  const forSale = sum((r) => r.state !== 'quarantined' && r.owner_kind === 'luba' && r.state === 'available')
  const investors = sum((r) => r.state !== 'quarantined' && r.owner_kind === 'investor')
  const consignment = sum((r) => r.state !== 'quarantined' && r.owner_kind === 'farmer')
  const other = Math.max(0, total - quarantined - forSale - investors - consignment)

  const toRelease = collections.filter((c) => c.status === 'approved').length
  const onHold = collections.filter((c) => c.status === 'locked').length
  const unpriced = payables.filter((p) => p.price_per_kg === null).length
  const toDispatch = transfers.filter((t) => t.source_hub_id === hubId && t.status === 'approved').length
  const toReceive = transfers.filter((t) => t.destination_hub_id === hubId
    && (t.status === 'in_transit' || t.status === 'partially_received')).length
  const payoutsOpen = payouts.filter((p) => p.status === 'requested' || p.status === 'approved')
  const payoutsOpenUgx = payoutsOpen.reduce((n, p) => n + p.amount_ugx, 0)

  const items: AttentionItem[] = [
    { to: '#hub-collections', label: 'Collections ready to release', count: toRelease, tone: 'warning' },
    { to: '#hub-collections', label: 'Collections on hold — do not release', count: onHold, tone: 'error' },
    { to: '#hub-payables', label: 'Lots with no farmer price yet', count: unpriced, tone: 'warning' },
    { to: '#hub-transfers', label: 'Transfers to dispatch', count: toDispatch, tone: 'info' },
    { to: '#hub-transfers', label: 'Transfers on their way to you', count: toReceive, tone: 'info' },
  ]

  return (
    <Stack spacing={2.5}>
      <section>
        <Stack direction="row" sx={{ alignItems: 'center', gap: 1.5, mb: 1.5 }}>
          <Typography variant="h3" component="h2">Today at this hub</Typography>
          {items.some((i) => i.count > 0) && (
            <Chip size="small" color="error" label={`${items.reduce((n, i) => n + i.count, 0)} to do`} />
          )}
        </Stack>
        <AttentionList items={items} caughtUp="No collections, prices or transfers need you right now." />
      </section>

      {total > 0 && (
        <section>
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr 1fr', md: '1fr 1fr 1fr' }, mb: 2 }}>
            <Stat label="Stock at this hub" value={formatKg(total)} accent={brand.field} />
            <Stat label="Quarantined" value={formatKg(quarantined)}
              note={quarantined > 0 ? 'Not for sale or collection' : 'None'} accent={quarantined > 0 ? brand.maize : brand.leaf} />
            <Stat label="Farmer payouts in progress" value={formatUGX(payoutsOpenUgx)}
              note={`${payoutsOpen.length} request${payoutsOpen.length === 1 ? '' : 's'}`} />
          </Box>
          <Paper sx={{ p: 2.5 }}>
            <Typography sx={{ fontWeight: 600, mb: 1 }}>Who owns what is here</Typography>
            <CompositionBar format={formatKg} ariaLabel="Stock at this hub by owner"
              parts={[
                { label: 'Luba, for sale', value: forSale },
                { label: 'Held by investors', value: investors },
                { label: 'Farmer consignment', value: consignment },
                { label: 'Reserved or in transit', value: other },
                { label: 'Quarantined', value: quarantined },
              ]} />
          </Paper>
        </section>
      )}
    </Stack>
  )
}
