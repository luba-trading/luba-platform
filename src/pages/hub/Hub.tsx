import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import TransferWriteOff from '../admin/TransferWriteOff'
import { dateOnly, dateTime, formatKg, formatUGX } from '../../lib/format'
import ReceiveDialog from './ReceiveDialog'
import RegisterFarmerDialog from './RegisterFarmerDialog'
import ReleaseDialog from './ReleaseDialog'
import FarmerPriceDialog from './FarmerPriceDialog'
import { RequestDialog, type FarmerTotal } from '../admin/FarmerPayouts'
import type { Hub as HubRow, HubCollection, HubLot, HubPayable, FarmerPayout, StockSummaryRow, HubTransfer, StockOwnerKind, FarmerDisbursementRequest } from '../../lib/types'
import StocktakePanel from './StocktakePanel'
import QualityLossDialog from './QualityLossDialog'
import HubOverview from './HubOverview'


export interface CommodityOption { id: string; code: string; name: string }

/** Hubs this person can work at: every active hub for admins, their assigned hubs for hub managers. */
async function loadHubs(isAdmin: boolean, userId: string) {
  const [h, c, a] = await Promise.all([
    supabase.from('hubs').select('id, code, name, district').eq('is_active', true).order('name'),
    supabase.from('commodities').select('id, code, name').order('name'),
    isAdmin ? Promise.resolve({ data: null, error: null })
      : supabase.from('hub_managers').select('hub_id').eq('user_id', userId),
  ])
  const assigned = a.data ? new Set(a.data.map((r) => r.hub_id as string)) : null
  return {
    error: (h.error ?? c.error ?? a.error)?.message ?? null,
    hubs: ((h.data ?? []) as HubRow[]).filter((x) => !assigned || assigned.has(x.id)),
    commodities: (c.data ?? []) as CommodityOption[],
  }
}

interface LotInspection {
  id: string
  lot_id: string
  lot_code: string
  hub_name: string
  commodity_name: string
  condition: string
  quality_grade: string | null
  action_required: string | null
  notes: string | null
  recorded_by_name: string | null
  recorded_at: string
}

async function loadHub(hubId: string) {
  const [s, l, c, p, t, po, tr, dr, qi] = await Promise.all([
    supabase.rpc('hub_stock_summary', { _hub_id: hubId }),
    supabase.rpc('list_hub_lots', { _hub_id: hubId, _limit: 30 }),
    supabase.rpc('list_hub_collections', { _hub_id: hubId }),
    // Consignment produce the platform owes a farmer for, per lot.
    supabase.rpc('list_hub_consignment_payables', { _hub_id: hubId }),
    // What each farmer is owed in total, and what is already on its way.
    supabase.rpc('get_farmer_payables'),
    supabase.rpc('list_farmer_payouts'),
    supabase.rpc('list_hub_transfers', { _hub_id: hubId, _limit: 50 }),
    supabase.rpc('list_farmer_disbursement_requests'),
    supabase.rpc('list_lot_quality_inspections', { _hub_id: hubId, _limit: 50 }),
  ])
  const err = [s, l, c, p, t, po, tr, dr, qi].find((r) => r.error)?.error?.message ?? null
  return {
    error: err,
    summary: (s.data ?? []) as StockSummaryRow[],
    lots: (l.data ?? []) as HubLot[],
    collections: (c.data ?? []) as HubCollection[],
    payables: (p.data ?? []) as HubPayable[],
    farmers: (t.data ?? []) as FarmerTotal[],
    payouts: (po.data ?? []) as FarmerPayout[],
    transfers: (tr.data ?? []) as HubTransfer[],
    disbursements: (dr.data ?? []) as FarmerDisbursementRequest[],
    inspections: (qi.data ?? []) as LotInspection[],
  }
}

/** Per commodity: what Luba can sell, consignment, investor-held, quarantined, anything else, total. */
function summarise(rows: StockSummaryRow[]) {
  const by = new Map<string, { forSale: number; consignment: number; investors: number; quarantined: number; other: number; total: number }>()
  for (const r of rows) {
    const t = by.get(r.commodity_id) ?? { forSale: 0, consignment: 0, investors: 0, quarantined: 0, other: 0, total: 0 }
    t.total += r.grams
    if (r.state === 'quarantined') t.quarantined += r.grams
    else if (r.owner_kind === 'investor') t.investors += r.grams
    else if (r.owner_kind === 'farmer') t.consignment += r.grams
    else if (r.state === 'available') t.forSale += r.grams
    else t.other += r.grams
    by.set(r.commodity_id, t)
  }
  return by
}

export default function Hub() {
  const { session, hasRole } = useAuth()
  const isAdmin = hasRole('platform_admin')
  const userId = session?.user.id ?? ''
  const [hubs, setHubs] = useState<HubRow[]>([])
  const [commodities, setCommodities] = useState<CommodityOption[]>([])
  const [hubId, setHubId] = useState('')
  const [summary, setSummary] = useState<StockSummaryRow[]>([])
  const [lots, setLots] = useState<HubLot[]>([])
  const [collections, setCollections] = useState<HubCollection[]>([])
  const [payables, setPayables] = useState<HubPayable[]>([])
  const [farmers, setFarmers] = useState<FarmerTotal[]>([])
  const [payouts, setPayouts] = useState<FarmerPayout[]>([])
  const [transfers, setTransfers] = useState<HubTransfer[]>([])
  const [disbursements, setDisbursements] = useState<FarmerDisbursementRequest[]>([])
  const [inspections, setInspections] = useState<LotInspection[]>([])
  const [paying, setPaying] = useState<FarmerTotal | null>(null)
  const [releasing, setReleasing] = useState<HubCollection | null>(null)
  const [pricing, setPricing] = useState<HubPayable | null>(null)
  const [requestingAdvance, setRequestingAdvance] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [receiving, setReceiving] = useState(false)
  const [registeringFarmer, setRegisteringFarmer] = useState(false)
  const [transferDialog, setTransferDialog] = useState(false)
  const [transferBusy, setTransferBusy] = useState<string | null>(null)
  const [transferError, setTransferError] = useState<string | null>(null)
  const [qualityOpen, setQualityOpen] = useState(false)

  useEffect(() => {
    let active = true
    void loadHubs(isAdmin, userId).then((d) => {
      if (!active) return
      setError(d.error)
      setHubs(d.hubs)
      setCommodities(d.commodities)
      setHubId((cur) => cur || d.hubs[0]?.id || '')
      if (d.hubs.length === 0) setLoading(false)
    })
    return () => { active = false }
  }, [isAdmin, userId])

  const apply = (d: Awaited<ReturnType<typeof loadHub>>) => {
    setError(d.error)
    setSummary(d.summary)
    setLots(d.lots)
    setCollections(d.collections)
    setPayables(d.payables)
    setFarmers(d.farmers)
    setPayouts(d.payouts)
    setTransfers(d.transfers)
    setDisbursements(d.disbursements)
    setInspections(d.inspections)
    setLoading(false)
  }
  const reload = useCallback(async () => { if (hubId) apply(await loadHub(hubId)) }, [hubId])

  useEffect(() => {
    if (!hubId) return
    let active = true
    void loadHub(hubId).then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [hubId])

  const hub = hubs.find((h) => h.id === hubId)
  const hubName = hub?.name
  const totals = useMemo(() => summarise(summary), [summary])

  const runTransferAction = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setTransferError(null)
    setTransferBusy(label)
    const { error: e } = await fn()
    setTransferBusy(null)
    if (e) { setTransferError(e.message); return }
    await reload()
  }

  // Farmers at this hub who are owed something. get_farmer_payables() covers every
  // hub an admin can see, so it is narrowed to this one; a hub manager only ever
  // gets their own anyway.
  const farmersOwing = useMemo(
    () => farmers.filter((f) => (!hubName || f.hub_name === hubName)
      && (f.account_balance > 0 || f.unpriced_lots > 0)),
    [farmers, hubName],
  )
  const pendingPayouts = useMemo(
    () => payouts.filter((p) => p.status === 'requested' || p.status === 'approved'),
    [payouts],
  )
  const hubDisbursements = useMemo(
    () => disbursements.filter((d) => !hubName || d.hub_name === hubName),
    [disbursements, hubName],
  )
  const advanceFarmers = useMemo(() => {
    const m = new Map<string, { farmer_id: string; farmer_name: string; phone: string | null }>()
    for (const p of payables) m.set(p.farmer_id, { farmer_id: p.farmer_id, farmer_name: p.farmer_name, phone: p.farmer_phone })
    for (const f of farmersOwing) if (!m.has(f.farmer_id)) m.set(f.farmer_id, { farmer_id: f.farmer_id, farmer_name: f.farmer_name, phone: f.phone })
    return Array.from(m.values()).sort((a, b) => a.farmer_name.localeCompare(b.farmer_name))
  }, [payables, farmersOwing])
  const name = (id: string) => commodities.find((c) => c.id === id)?.name ?? 'Commodity'
  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {!loading && hubs.length === 0 ? (
        <Paper sx={{ p: 3 }}>
          <Typography color="text.secondary">You are not assigned to a hub yet. Ask a platform admin to add you.</Typography>
        </Paper>
      ) : (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { sm: 'center' } }}>
            {hubs.length > 1 ? (
              <TextField select label="Hub" value={hubId} onChange={(e) => setHubId(e.target.value)} sx={{ minWidth: 220 }}>
                {hubs.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>)}
              </TextField>
            ) : (
              <Typography variant="h2" component="h1">{hub?.name}</Typography>
            )}
            <Box sx={{ flex: 1 }} />
            <Button variant="outlined" onClick={() => setRegisteringFarmer(true)} disabled={!hubId}>
              Register farmer
            </Button>
            <Button variant="outlined" onClick={() => setQualityOpen(true)} disabled={!hubId || lots.length === 0}>
              Quality / loss
            </Button>
            <Button variant="outlined" onClick={() => setTransferDialog(true)} disabled={!hubId || commodities.length === 0}>
              Request transfer
            </Button>
            <Button variant="contained" onClick={() => setReceiving(true)} disabled={!hubId || commodities.length === 0}>
              Receive delivery
            </Button>
          </Stack>

          {hubId && (
            <HubOverview hubId={hubId} summary={summary} collections={collections}
              payables={payables} transfers={transfers} payouts={payouts} />
          )}

          <section>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Stock at this hub</Typography>
            {totals.size === 0 && !loading ? (
              <Paper sx={{ p: 3 }}><Typography color="text.secondary">No stock recorded here yet.</Typography></Paper>
            ) : (
              <Paper>
                {[...totals.entries()].map(([commodityId, t], i) => (
                  <Box key={commodityId}>
                    {i > 0 && <Divider />}
                    <Box sx={{ p: 2 }}>
                      <Stack direction="row" sx={{ alignItems: 'baseline', mb: 1 }}>
                        <Typography sx={{ fontWeight: 600, flex: 1 }}>{name(commodityId)}</Typography>
                        <Typography sx={{ fontWeight: 600 }}>{formatKg(t.total)}</Typography>
                      </Stack>
                      <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(4, 1fr)' } }}>
                        <Figure label="Luba, for sale" grams={t.forSale} />
                        <Figure label="Held by investors" grams={t.investors} />
                        <Figure label="Consignment" grams={t.consignment} />
                        <Figure label="Quarantined" grams={t.quarantined} warn={t.quarantined > 0} />
                        {t.other > 0 && <Figure label="Reserved or in transit" grams={t.other} />}
                      </Box>
                    </Box>
                  </Box>
                ))}
              </Paper>
            )}
          </section>

          {collections.length > 0 && (
            <section id="hub-collections">
              <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Ready for collection</Typography>
              <Paper>
                {collections.map((c, i) => (
                  <Box key={c.id}>
                    {i > 0 && <Divider />}
                    <Stack spacing={1} sx={{ p: 2 }}>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                        <Typography sx={{ fontWeight: 600, flex: 1 }}>{formatKg(c.grams)} {name(c.commodity_id)}</Typography>
                        {c.status === 'locked' && <Chip size="small" color="error" label="On hold" />}
                      </Stack>
                      <Typography variant="body2">
                        Collector: {c.collector_name}{c.collector_phone ? `, ${c.collector_phone}` : ''}
                        {c.investor_name && c.investor_name !== c.collector_name ? ` · for ${c.investor_name}` : ''}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {c.preferred_date ? `Expected ${dateOnly(c.preferred_date)} · ` : ''}{c.lot_codes}
                      </Typography>
                      {c.status === 'locked' ? (
                        <Typography variant="body2" color="error">Too many wrong codes. Do not release until an admin unlocks it.</Typography>
                      ) : (
                        <Box><Button variant="contained" size="small" onClick={() => setReleasing(c)}>Release</Button></Box>
                      )}
                    </Stack>
                  </Box>
                ))}
              </Paper>
            </section>
          )}

          {payables.length > 0 && (
            <section id="hub-payables">
              <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Owed to farmers</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Consignment produce that has not been paid for yet. A lot with no price cannot be settled —
                agreeing one here is what makes it payable.
              </Typography>
              <Paper>
                {payables.map((p, i) => (
                  <Box key={p.lot_id}>
                    {i > 0 && <Divider />}
                    <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }}>{p.farmer_name}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {formatKg(p.held_grams)} {p.commodity} · {p.lot_code}
                          {p.farmer_phone ? ` · ${p.farmer_phone}` : ''}
                        </Typography>
                        {p.price_per_kg === null ? (
                          <Typography variant="body2" color="warning.main">
                            No price agreed yet
                          </Typography>
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            {formatUGX(p.price_per_kg)}/kg
                            {p.price_agreed_on ? ` · agreed ${dateOnly(p.price_agreed_on)}` : ''}
                          </Typography>
                        )}
                      </Box>
                      <Box sx={{ textAlign: 'right' }}>
                        <Typography sx={{ fontWeight: 600 }}>
                          {p.owed_ugx === null ? '—' : formatUGX(p.owed_ugx)}
                        </Typography>
                        <Button size="small" onClick={() => setPricing(p)}>
                          {p.price_per_kg === null ? 'Set price' : 'Change price'}
                        </Button>
                      </Box>
                    </Stack>
                  </Box>
                ))}
              </Paper>
            </section>
          )}

          {farmersOwing.length > 0 && (
            <section>
              <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Pay farmers</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                What each farmer is owed once their produce has been bought out of consignment. Paying is
                two steps and that is deliberate: you ask, and a different admin approves. The money is
                not sent from here.
              </Typography>
              <Paper>
                {farmersOwing.map((f, i) => {
                  const onItsWay = payouts
                    .filter((p) => p.farmer_name === f.farmer_name && (p.status === 'requested' || p.status === 'approved'))
                    .reduce((n, p) => n + p.amount_ugx, 0)
                  return (
                    <Box key={f.farmer_id}>
                      {i > 0 && <Divider />}
                      <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 600 }}>{f.farmer_name}</Typography>
                          <Typography variant="body2" color="text.secondary">
                            {formatKg(f.grams_held)} in consignment
                            {f.unpriced_lots > 0
                              ? ` · ${f.unpriced_lots} lot${f.unpriced_lots > 1 ? 's' : ''} with no price yet`
                              : ''}
                          </Typography>
                          {onItsWay > 0 && (
                            <Typography variant="body2" color="info.main">
                              {formatUGX(onItsWay)} already on its way
                            </Typography>
                          )}
                        </Box>
                        <Box sx={{ textAlign: 'right' }}>
                          <Typography sx={{ fontWeight: 600 }}>
                            {f.account_balance > 0 ? formatUGX(f.account_balance) : 'Nothing payable yet'}
                          </Typography>
                          {/* A farmer whose lots have no agreed price is owed nothing
                              *yet*, which is not the same as being owed zero. Paying
                              them means agreeing a price first, so the hint says that
                              rather than offering a disabled button and no reason. */}
                          {f.account_balance > 0 ? (
                            <Button size="small" onClick={() => setPaying(f)}>Pay</Button>
                          ) : (
                            <Typography variant="caption" color="text.secondary">
                              Set a price above first
                            </Typography>
                          )}
                        </Box>
                      </Stack>
                    </Box>
                  )
                })}
              </Paper>
            </section>
          )}

          {pendingPayouts.length > 0 && (
            <section>
              <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Payments in progress</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Nothing here can be changed by the person who asked for it — approval and sending both
                need a different admin.
              </Typography>
              <Paper>
                {pendingPayouts.map((p, i) => (
                  <Box key={p.id}>
                    {i > 0 && <Divider />}
                    <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }}>{p.farmer_name}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {p.destination ?? 'Destination not recorded'} · asked by {p.requested_by_name ?? 'someone'}
                          {p.payout_reference ? ` · ${p.payout_reference}` : ''}
                        </Typography>
                      </Box>
                      <Box sx={{ textAlign: 'right' }}>
                        <Typography sx={{ fontWeight: 600 }}>{formatUGX(p.amount_ugx)}</Typography>
                        <Chip size="small" label={p.status === 'approved' ? 'Approved, to send' : 'Waiting for approval'}
                          color={p.status === 'approved' ? 'info' : 'warning'} />
                      </Box>
                    </Stack>
                  </Box>
                ))}
              </Paper>
            </section>
          )}

          <section id="hub-disbursement-requests">
            <Stack direction="row" spacing={2} sx={{ mb: 0.5, alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <Box>
                <Typography variant="h3" component="h2">Advance requests</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  Consignment advance requests for this hub. A request is recorded here, but money only moves after a different admin approves it.
                </Typography>
              </Box>
              <Button size="small" variant="outlined" onClick={() => setRequestingAdvance(true)} sx={{ flexShrink: 0 }}>
                Request advance
              </Button>
            </Stack>
            {hubDisbursements.length === 0 && !loading ? (
              <Paper sx={{ p: 3 }}><Typography color="text.secondary">No advance/disbursement requests for this hub yet.</Typography></Paper>
            ) : hubDisbursements.length > 0 ? (
              <Paper>
                {hubDisbursements.map((d, i) => (
                  <Box key={d.id}>
                    {i > 0 && <Divider />}
                    <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }}>{d.farmer_name} · {formatUGX(d.amount_ugx)}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {d.kind === 'consignment_advance' ? 'Consignment advance' : 'Obligation payment'}
                          {d.commodity_name ? ` · ${d.commodity_name}` : ''}
                          {d.reference ? ` · Ref ${d.reference}` : ''}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Asked by {d.requested_by_name ?? 'someone'} · {dateTime(d.requested_at)}
                          {d.note ? ` · ${d.note}` : ''}
                        </Typography>
                        {d.cancel_reason && <Typography variant="body2" color="error">Cancelled: {d.cancel_reason}</Typography>}
                      </Box>
                      <Box sx={{ textAlign: 'right' }}>
                        <Chip size="small"
                          label={d.status === 'pending' ? 'Waiting for approval' : d.status === 'approved' ? 'Approved' : 'Cancelled'}
                          color={d.status === 'pending' ? 'warning' : d.status === 'approved' ? 'success' : 'default'} />
                        {d.approved_by_name && <Typography variant="caption" sx={{ display: 'block' }} color="text.secondary">by {d.approved_by_name}</Typography>}
                      </Box>
                    </Stack>
                  </Box>
                ))}
              </Paper>
            ) : null}
          </section>

          <section id="hub-transfers">
            <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Transfers</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Move stock between hubs. Stock is unavailable for sale while in transit. Receiving creates a new lot at the destination hub.
            </Typography>
            {transferError && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setTransferError(null)}>{transferError}</Alert>}
            {transfers.length === 0 && !loading ? (
              <Paper sx={{ p: 3 }}><Typography color="text.secondary">No transfers for this hub yet.</Typography></Paper>
            ) : transfers.length > 0 ? (
              <Paper>
                {transfers.map((t, i) => {
                  const outgoing = t.source_hub_id === hubId
                  const incoming = t.destination_hub_id === hubId
                  const busy = transferBusy === t.id
                  const remaining = t.dispatched_grams - t.received_grams - t.discrepancy_grams
                  return (
                    <Box key={t.id}>
                      {i > 0 && <Divider />}
                      <Stack spacing={1} sx={{ p: 2 }}>
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }} useFlexGap>
                          <Typography sx={{ fontWeight: 600, flex: 1 }}>
                            {formatKg(t.requested_grams)} {t.commodity_name}
                          </Typography>
                          <Chip size="small" label={t.status.replace(/_/g, ' ')} color={
                            t.status === 'received' ? 'success'
                              : t.status === 'in_transit' || t.status === 'partially_received' ? 'warning'
                              : t.status === 'cancelled' ? 'default'
                              : 'info'
                          } />
                          {outgoing && <Chip size="small" variant="outlined" label={`To ${t.destination_hub_name}`} />}
                          {incoming && <Chip size="small" variant="outlined" label={`From ${t.source_hub_name}`} />}
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                          {t.source_hub_name} → {t.destination_hub_name} · {t.owner_kind} stock · {dateTime(t.requested_at)}
                          {t.reference ? ` · Ref ${t.reference}` : ''}
                        </Typography>
                        {t.dispatched_grams > 0 && (
                          <Typography variant="body2" color="text.secondary">
                            Dispatched {formatKg(t.dispatched_grams)}
                            {t.received_grams > 0 ? ` · received ${formatKg(t.received_grams)}` : ''}
                            {t.discrepancy_grams > 0 ? ` · discrepancy ${formatKg(t.discrepancy_grams)}` : ''}
                            {remaining > 0 ? ` · ${formatKg(remaining)} still in transit` : ''}
                          </Typography>
                        )}
                        {t.note && <Typography variant="body2" color="text.secondary">Note: {t.note}</Typography>}
                        {t.receipt_note && <Typography variant="body2" color="text.secondary">Receipt note: {t.receipt_note}</Typography>}
                        {t.cancel_reason && <Typography variant="body2" color="text.secondary">Cancel reason: {t.cancel_reason}</Typography>}
                        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
                          {isAdmin && t.status === 'requested' && (
                            <Button size="small" variant="contained" disabled={busy || transferBusy !== null}
                              onClick={() => void runTransferAction(t.id, () => supabase.rpc('approve_hub_transfer', { _transfer_id: t.id }))}>
                              Approve
                            </Button>
                          )}
                          {outgoing && t.status === 'approved' && (
                            <Button size="small" variant="contained" disabled={busy || transferBusy !== null}
                              onClick={() => void runTransferAction(t.id, () => supabase.rpc('dispatch_hub_transfer', { _transfer_id: t.id }))}>
                              Dispatch
                            </Button>
                          )}
                          {incoming && (t.status === 'in_transit' || t.status === 'partially_received') && (
                            <Button size="small" variant="contained" disabled={busy || transferBusy !== null}
                              onClick={() => {
                                const kg = window.prompt(`Kilograms received (remaining ${remaining / 1000} kg):`, String(remaining / 1000))
                                if (kg == null) return
                                const grams = Math.round(Number(kg) * 1000)
                                if (!Number.isFinite(grams) || grams <= 0) { setTransferError('Enter a valid quantity in kg.'); return }
                                const note = window.prompt('Receipt note (optional):', '') ?? ''
                                void runTransferAction(t.id, () => supabase.rpc('receive_hub_transfer', {
                                  _transfer_id: t.id,
                                  _received_grams: grams,
                                  _receipt_condition: null,
                                  _receipt_note: note || null,
                                }))
                              }}>
                              Receive
                            </Button>
                          )}
                          {(outgoing || isAdmin) && (t.status === 'requested' || t.status === 'approved') && (
                            <Button size="small" color="inherit" disabled={busy || transferBusy !== null}
                              onClick={() => {
                                const reason = window.prompt('Cancel reason (optional):', '') ?? ''
                                void runTransferAction(t.id, () => supabase.rpc('cancel_hub_transfer', { _transfer_id: t.id, _reason: reason || null }))
                              }}>
                              Cancel
                            </Button>
                          )}
                          {isAdmin && (t.status === 'in_transit' || t.status === 'partially_received') && remaining > 0 && (
                            <TransferWriteOff t={t} me={userId} busy={busy || transferBusy !== null}
                              run={(id, fn) => void runTransferAction(id, fn)} fail={setTransferError} />
                          )}
                        </Stack>
                      </Stack>
                    </Box>
                  )
                })}
              </Paper>
            ) : null}
          </section>

          {hub && <StocktakePanel hub={hub} isAdmin={isAdmin} />}

          <section>
            <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Quality inspections</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Recent quality inspections recorded for lots at this hub.
            </Typography>
            {inspections.length === 0 && !loading ? (
              <Paper sx={{ p: 3 }}><Typography color="text.secondary">No quality inspections recorded for this hub yet.</Typography></Paper>
            ) : inspections.length > 0 ? (
              <Paper>
                {inspections.map((q, i) => (
                  <Box key={q.id}>
                    {i > 0 && <Divider />}
                    <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'flex-start' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }}>{q.lot_code} · {q.commodity_name}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          Condition: {q.condition}
                          {q.quality_grade ? ` · Grade ${q.quality_grade}` : ''}
                          {q.action_required ? ` · Action: ${q.action_required}` : ''}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          {dateTime(q.recorded_at)}{q.recorded_by_name ? ` · ${q.recorded_by_name}` : ''}
                        </Typography>
                        {q.notes && <Typography variant="body2">{q.notes}</Typography>}
                      </Box>
                      <Chip size="small"
                        label={q.action_required ?? 'recorded'}
                        color={q.action_required === 'quarantine' ? 'warning' : q.action_required === 'dispose' ? 'error' : 'default'} />
                    </Stack>
                  </Box>
                ))}
              </Paper>
            ) : null}
          </section>

          <section>
            <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recent deliveries</Typography>
            {lots.length === 0 && !loading ? (
              <Paper sx={{ p: 3 }}><Typography color="text.secondary">No deliveries recorded here yet.</Typography></Paper>
            ) : (
              <Paper>
                {lots.map((l, i) => (
                  <Box key={l.id}>
                    {i > 0 && <Divider />}
                    <Box sx={{ p: 2 }}>
                      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }} useFlexGap>
                        <Typography sx={{ fontWeight: 600, flex: 1 }}>{name(l.commodity_id)} · {formatKg(l.delivered_grams)}</Typography>
                        {l.arrangement === 'consignment' && <Chip size="small" label="Consignment" />}
                        {l.still_quarantined_grams > 0 && <Chip size="small" color="warning" label={`${formatKg(l.still_quarantined_grams)} quarantined`} />}
                      </Stack>
                      <Typography variant="body2" color="text.secondary">
                        {l.lot_code} · {dateTime(l.received_at)}
                        {l.received_by_name ? ` · ${l.received_by_name}` : ''}
                      </Typography>
                      <Typography variant="body2">
                        Accepted {formatKg(l.accepted_grams)}
                        {l.quarantined_grams > 0 ? ` · quarantined ${formatKg(l.quarantined_grams)}` : ''}
                        {l.rejected_grams > 0 ? ` · rejected ${formatKg(l.rejected_grams)} (${l.rejection_reason})` : ''}
                      </Typography>
                      {(l.farmer_name || l.quality_grade || l.farmer_price_per_kg_ugx || l.reference) && (
                        <Typography variant="body2" color="text.secondary">
                          {[l.farmer_name && `Farmer: ${l.farmer_name}`, l.quality_grade && `Grade ${l.quality_grade}`,
                            l.farmer_price_per_kg_ugx && `${formatUGX(l.farmer_price_per_kg_ugx)}/kg`, l.reference && `Ref ${l.reference}`]
                            .filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                      {(l.agreement_reference || l.payment_terms || l.quality_terms || l.delivery_terms || l.agreement_notes) && (
                        <Typography variant="body2" color="text.secondary">
                          {[l.agreement_reference && `Agreement ${l.agreement_reference}`, l.payment_terms && `Payment: ${l.payment_terms}`,
                            l.quality_terms && `Quality: ${l.quality_terms}`, l.delivery_terms && `Delivery: ${l.delivery_terms}`,
                            l.agreement_notes && `Notes: ${l.agreement_notes}`]
                            .filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                    </Box>
                  </Box>
                ))}
              </Paper>
            )}
          </section>
        </>
      )}

      {releasing && (
        <ReleaseDialog collection={releasing} commodityName={name(releasing.commodity_id)}
          onClose={() => setReleasing(null)} onDone={() => void reload()} />
      )}
      {registeringFarmer && hub && (
        <RegisterFarmerDialog hub={hub} onClose={() => setRegisteringFarmer(false)} />
      )}
      {pricing && (
        <FarmerPriceDialog payable={pricing} onClose={() => setPricing(null)} onDone={() => void reload()} />
      )}
      {paying && (
        <RequestDialog farmer={paying} onClose={() => setPaying(null)} onDone={() => { setPaying(null); void reload() }} />
      )}
      {receiving && hub && (
        <ReceiveDialog hub={hub} commodities={commodities} onClose={() => setReceiving(false)} onDone={() => void reload()} />
      )}
      {qualityOpen && (
        <QualityLossDialog lots={lots} commodities={commodities} onClose={() => setQualityOpen(false)} onDone={() => { setQualityOpen(false); void reload() }} />
      )}
      {transferDialog && hub && (
        <RequestTransferDialog
          hub={hub}
          commodities={commodities}
          onClose={() => setTransferDialog(false)}
          onDone={() => { setTransferDialog(false); void reload() }}
        />
      )}
      {requestingAdvance && hub && (
        <RequestAdvanceDialog
          hub={hub}
          farmers={advanceFarmers}
          lots={payables}
          onClose={() => setRequestingAdvance(false)}
          onDone={() => { setRequestingAdvance(false); void reload() }}
        />
      )}
    </Stack>
  )
}

function Figure({ label, grams, warn }: { label: string; grams: number; warn?: boolean }) {
  return (
    <Box>
      <Typography variant="body2" color="text.secondary">{label}</Typography>
      <Typography color={warn ? 'warning.main' : undefined}>{formatKg(grams)}</Typography>
    </Box>
  )
}

function RequestTransferDialog({
  hub,
  commodities,
  onClose,
  onDone,
}: {
  hub: HubRow
  commodities: CommodityOption[]
  onClose: () => void
  onDone: () => void
}) {
  const [destinations, setDestinations] = useState<HubRow[]>([])
  const [destinationHubId, setDestinationHubId] = useState('')
  const [commodityCode, setCommodityCode] = useState(commodities[0]?.code ?? '')
  const [ownerKind, setOwnerKind] = useState<StockOwnerKind>('luba')
  const [ownerId, setOwnerId] = useState('')
  const [farmers, setFarmers] = useState<{id:string;full_name:string}[]>([])
  const [quantityKg, setQuantityKg] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void supabase.from('hubs').select('id, code, name, district').eq('is_active', true).order('name').then(({ data }) => {
      if (!active) return
      const ds = ((data ?? []) as HubRow[]).filter((h) => h.id !== hub.id)
      setDestinations(ds)
      setDestinationHubId((cur) => cur || ds[0]?.id || '')
    })
    void supabase.from('farmers').select('id,full_name').order('full_name').then(({ data }) => {
      if (!active) return
      setFarmers((data ?? []) as {id:string;full_name:string}[])
    })
    return () => { active = false }
  }, [hub.id])

  const submit = async () => {
    setError(null)
    const kg = Number(quantityKg)
    if (!destinationHubId) { setError('Choose a destination hub.'); return }
    if (!commodityCode) { setError('Choose a commodity.'); return }
    if (!Number.isFinite(kg) || kg <= 0) { setError('Enter a quantity greater than zero.'); return }
    if (ownerKind !== 'luba' && !ownerId.trim()) { setError('Choose the stock owner.'); return }
    setSaving(true)
    const { error: e } = await supabase.rpc('request_hub_transfer', {
      _client_request_id: crypto.randomUUID(),
      _source_hub_id: hub.id,
      _destination_hub_id: destinationHubId,
      _commodity_code: commodityCode,
      _owner_kind: ownerKind,
      _owner_id: ownerKind === 'luba' ? null : ownerId.trim(),
      _quantity_kg: kg,
      _reference: reference.trim() || null,
      _note: note.trim() || null,
    })
    setSaving(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Request transfer from {hub.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            select
            label="Destination hub"
            value={destinationHubId}
            onChange={(e) => setDestinationHubId(e.target.value)}
            fullWidth
          >
            {destinations.map((h) => (
              <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Commodity"
            value={commodityCode}
            onChange={(e) => setCommodityCode(e.target.value)}
            fullWidth
          >
            {commodities.map((c) => (
              <MenuItem key={c.id} value={c.code}>{c.name}</MenuItem>
            ))}
          </TextField>
          <TextField select label="Stock owner" value={ownerKind} onChange={(e) => { setOwnerKind(e.target.value as StockOwnerKind); setOwnerId('') }} fullWidth>
            <MenuItem value="luba">Luba-owned stock</MenuItem>
            <MenuItem value="farmer">Farmer-owned (consignment)</MenuItem>
            <MenuItem value="investor">Investor-owned</MenuItem>
          </TextField>
          {ownerKind === 'farmer' && (
            <TextField select label="Farmer" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} fullWidth>
              {farmers.map((f) => <MenuItem key={f.id} value={f.id}>{f.full_name}</MenuItem>)}
            </TextField>
          )}
          {ownerKind === 'investor' && (
            <TextField label="Investor profile ID (UUID)" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} fullWidth helperText="Use the investor’s profile/user ID." />
          )}
          <TextField
            label="Quantity (kg)"
            type="number"
            value={quantityKg}
            onChange={(e) => setQuantityKg(e.target.value)}
            slotProps={{ htmlInput: { min: 0, step: '0.001' } }}
            fullWidth
          />
          <TextField
            label="Reference (optional)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            fullWidth
          />
          <TextField
            label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            fullWidth
            multiline
            minRows={2}
          />
          <Typography variant="body2" color="text.secondary">
            This requests a transfer of available stock. Ownership does not change. An admin must approve before dispatch.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={saving}>
          {saving ? 'Requesting…' : 'Request transfer'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function RequestAdvanceDialog({
  hub,
  farmers,
  lots,
  onClose,
  onDone,
}: {
  hub: HubRow
  farmers: { farmer_id: string; farmer_name: string; phone: string | null }[]
  lots: HubPayable[]
  onClose: () => void
  onDone: () => void
}) {
  const [farmerId, setFarmerId] = useState(farmers[0]?.farmer_id ?? '')
  const farmer = farmers.find((f) => f.farmer_id === farmerId) ?? farmers[0]
  const farmerLots = lots.filter((l) => l.farmer_id === farmerId)
  const [lotId, setLotId] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState('')
  const [bankName, setBankName] = useState('')
  const [bankAccountNumber, setBankAccountNumber] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // When farmer changes, reset lot and prefill phone.
  const selectFarmer = (id: string) => {
    setFarmerId(id)
    setLotId('')
    const f = farmers.find((x) => x.farmer_id === id)
    if (f?.phone) setNumber(f.phone)
  }

  // Prefill phone once.
  useEffect(() => {
    if (farmer?.phone && !number) setNumber(farmer.phone)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const value = Number(amount.replace(/[,\s]/g, ''))
  const amountOk = Number.isInteger(value) && value > 0
  const detailsMissing = method === 'mobile_money'
    ? number.trim() === ''
    : bankName.trim() === '' || bankAccountNumber.trim() === ''
  const ready = Boolean(farmerId) && amountOk && !detailsMissing && reference.trim() !== ''

  const submit = async () => {
    if (!ready) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_consignment_advance', {
      _farmer_id: farmerId,
      _hub_id: hub.id,
      _amount_ugx: value,
      _lot_id: lotId || null,
      _due_date: dueDate || null,
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_number: method === 'bank' ? bankAccountNumber.trim() : null,
      _reference: reference.trim(),
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Request consignment advance</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {farmers.length === 0 ? (
            <Alert severity="info">No farmers with consignment stock at this hub yet.</Alert>
          ) : (
            <>
              <TextField select label="Farmer" value={farmerId} onChange={(e) => selectFarmer(e.target.value)} fullWidth>
                {farmers.map((f) => (
                  <MenuItem key={f.farmer_id} value={f.farmer_id}>
                    {f.farmer_name}{f.phone ? ` (${f.phone})` : ''}
                  </MenuItem>
                ))}
              </TextField>
              <TextField select label="Consignment lot (optional)" value={lotId} onChange={(e) => setLotId(e.target.value)} fullWidth>
                <MenuItem value="">No specific lot</MenuItem>
                {farmerLots.map((l) => (
                  <MenuItem key={l.lot_id} value={l.lot_id}>
                    {l.lot_code} · {l.commodity} · {formatKg(l.held_grams)} held
                  </MenuItem>
                ))}
              </TextField>
              <TextField label="Advance amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" fullWidth />
              <TextField label="Due date (optional)" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
              <TextField select label="Payment method" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')} fullWidth>
                <MenuItem value="mobile_money">Mobile money</MenuItem>
                <MenuItem value="bank">Bank</MenuItem>
              </TextField>
              {method === 'mobile_money' ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')} sx={{ minWidth: 160 }}>
                    <MenuItem value="MTN">MTN</MenuItem>
                    <MenuItem value="AIRTEL">Airtel</MenuItem>
                  </TextField>
                  <TextField label="Mobile money number" value={number} onChange={(e) => setNumber(e.target.value)} fullWidth />
                </Stack>
              ) : (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField label="Bank name" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth />
                  <TextField label="Account number" value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} fullWidth />
                </Stack>
              )}
              <TextField label="Payment reference" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth helperText="Required. Used for reconciliation and the approval record." />
              <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
              <Typography variant="body2" color="text.secondary">
                This records an advance request only. A different admin must approve it before any money is paid out.
              </Typography>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Submitting…' : 'Submit request'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
