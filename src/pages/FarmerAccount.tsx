import { useEffect, useState } from 'react'
import {
  Alert, Box, Chip, Divider, LinearProgress, Paper, Stack, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { dateOnly, formatKg, formatUGX } from '../lib/format'
import { brand } from '../theme'
import { Stat } from '../components/dashboard'
import type { FarmerPayoutStatus, MyFarmerDelivery, MyFarmerOwed, MyFarmerPayout } from '../lib/types'

interface MyFarmerSettlement {
  farmer_name: string
  farmer_payable_balance_ugx: number
  consignment_priced_value_ugx: number
  consignment_unpriced_lots: number
  outright_credit_recorded_ugx: number
  outright_credit_paid_ugx: number
  outright_credit_outstanding_ugx: number
  consignment_advances_taken_ugx: number
  consignment_advances_recovered_ugx: number
  consignment_advance_outstanding_ugx: number
  farmer_payouts_paid_ugx: number
  settlement_deductions_ugx?: number
  settlement_credits_ugx?: number
  settlement_adjustments_net_ugx?: number
  net_amount_due_to_farmer_ugx: number
}

interface SettlementLine {
  occurred_at: string
  line_kind: string
  description: string
  amount_ugx: number
  direction: string
  status: string
  reference: string | null
}

interface MyFarmerObligation {
  id: string
  kind: 'outright_credit' | 'consignment_advance'
  hub_name: string
  lot_code: string | null
  commodity_name: string | null
  principal_ugx: number
  amount_settled_ugx: number
  outstanding_ugx: number
  due_date: string | null
  status: string
  reference: string | null
  note: string | null
  created_at: string
}

async function loadAll() {
  const [o, p, d, s, ob, lines] = await Promise.all([
    supabase.rpc('get_my_farmer_owed'),
    supabase.rpc('get_my_farmer_payouts'),
    supabase.rpc('get_my_farmer_deliveries'),
    supabase.rpc('get_my_farmer_settlement_statement'),
    supabase.rpc('get_my_farmer_obligations'),
    supabase.rpc('list_my_farmer_settlement_lines', { _limit: 100 }),
  ])
  return {
    error: (o.error ?? p.error ?? d.error)?.message ?? null,
    owed: ((o.data ?? []) as MyFarmerOwed[])[0] ?? null,
    payouts: (p.data ?? []) as MyFarmerPayout[],
    deliveries: (d.data ?? []) as MyFarmerDelivery[],
    settlement: ((s.data ?? []) as MyFarmerSettlement[])[0] ?? null,
    obligations: (ob.data ?? []) as MyFarmerObligation[],
    lines: (lines.data ?? []) as SettlementLine[],
  }
}

const statusChip: Record<FarmerPayoutStatus, { label: string; color: 'warning' | 'info' | 'success' | 'default' }> = {
  requested: { label: 'Being checked', color: 'warning' },
  approved: { label: 'On its way', color: 'info' },
  paid: { label: 'Sent', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'default' },
}

/**
 * A farmer's own page: what they delivered, what they are owed, and what has
 * been sent to them.
 *
 * The reason this exists at all is that a farmer's only way to know whether
 * they had been paid used to be to phone the hub. Everything here is read from
 * the caller's own records — there is no farmer id in a URL to tamper with, and
 * the database resolves who the caller is from their login or their verified
 * phone number.
 *
 * "Owed" and "on its way" are never added together: money that has been approved
 * but not sent is not in the farmer's pocket, and saying otherwise would be the
 * same dishonesty as calling an unrealised gain cash.
 */
export default function FarmerAccount() {
  const [owed, setOwed] = useState<MyFarmerOwed | null>(null)
  const [payouts, setPayouts] = useState<MyFarmerPayout[]>([])
  const [deliveries, setDeliveries] = useState<MyFarmerDelivery[]>([])
  const [settlement, setSettlement] = useState<MyFarmerSettlement | null>(null)
  const [obligations, setObligations] = useState<MyFarmerObligation[]>([])
  const [lines, setLines] = useState<SettlementLine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void loadAll().then((d) => {
      if (!active) return
      setError(d.error)
      setOwed(d.owed)
      setPayouts(d.payouts)
      setDeliveries(d.deliveries)
      setSettlement(d.settlement)
      setObligations(d.obligations)
      setLines(d.lines)
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const nothingRecorded = !loading && !owed && deliveries.length === 0 && payouts.length === 0

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Typography variant="h2" component="h1">
          {owed ? owed.farmer_name : 'Your deliveries'}
        </Typography>
        <Typography color="text.secondary">
          What you have delivered to Luba, what you are owed, and what has been sent to you.
        </Typography>
      </Box>

      {nothingRecorded && (
        <Paper sx={{ p: 3 }}>
          <Typography sx={{ mb: 0.5 }}>Nothing is recorded against this account yet.</Typography>
          <Typography variant="body2" color="text.secondary">
            If you have delivered produce to a hub, ask the hub staff to check that the phone
            number on your Luba account is the same one they registered for you.
          </Typography>
        </Paper>
      )}

      {owed && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: '1fr 1fr 1fr' } }}>
          <Stat label="Owed to you now" value={formatUGX(owed.owed_ugx)} accent={brand.maize}
            note="For produce Luba has bought from you and not yet paid for." />
          <Stat label="On its way" value={formatUGX(owed.on_its_way_ugx)} accent={brand.field}
            note="Approved for payment but not yet sent. It is not in your hands until it shows as Sent below." />
          <Stat label="Delivered so far" value={formatKg(deliveries.reduce((n, d) => n + d.accepted_grams, 0))}
            note={`${deliveries.length} deliver${deliveries.length === 1 ? 'y' : 'ies'} accepted`} />
        </Box>
      )}

      {settlement && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Settlement statement</Typography>
          <Paper sx={{ p: 2.5 }}>
            <Stack spacing={1}>
              <Typography variant="body2">Ledger balance (posted, source of truth): <b>{formatUGX(settlement.farmer_payable_balance_ugx)}</b></Typography>
              <Divider />
              <Typography variant="body2">Outright credit recorded: <b>{formatUGX(settlement.outright_credit_recorded_ugx)}</b> · paid {formatUGX(settlement.outright_credit_paid_ugx)} · outstanding {formatUGX(settlement.outright_credit_outstanding_ugx)}</Typography>
              <Typography variant="body2">Consignment advances taken: <b>{formatUGX(settlement.consignment_advances_taken_ugx)}</b> · recovered {formatUGX(settlement.consignment_advances_recovered_ugx)} · outstanding {formatUGX(settlement.consignment_advance_outstanding_ugx)}</Typography>
              <Typography variant="body2">Consignment stock value (priced, still held): <b>{formatUGX(settlement.consignment_priced_value_ugx)}</b>{settlement.consignment_unpriced_lots > 0 ? ` (${settlement.consignment_unpriced_lots} lot(s) not priced yet)` : ''}</Typography>
              <Typography variant="body2">Settlement adjustments: deductions <b>{formatUGX(settlement.settlement_deductions_ugx ?? 0)}</b> · credits {formatUGX(settlement.settlement_credits_ugx ?? 0)} · net {(settlement.settlement_adjustments_net_ugx ?? 0) >= 0 ? '+' : ''}{formatUGX(settlement.settlement_adjustments_net_ugx ?? 0)}</Typography>
              <Typography variant="body2">Farmer payouts paid (all time): <b>{formatUGX(settlement.farmer_payouts_paid_ugx)}</b></Typography>
              <Divider />
              <Typography variant="body2" color="text.secondary">
                Net due is the posted ledger balance (source of truth). It reflects outright credits, consignment buyouts, advances/payments, and recorded commissions/charges/adjustments. Consignment held value becomes payable when produce is bought out/sold and settled; advances outstanding are recovered in settlement.
              </Typography>
            </Stack>
          </Paper>
        </section>
      )}

      {lines.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Settlement activity</Typography>
          <Paper>
            {lines.map((l, i) => (
              <Box key={`${l.occurred_at}-${l.line_kind}-${i}`}>
                {i > 0 && <Divider />}
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 2, alignItems: { sm: 'center' } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{l.description}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {dateOnly(l.occurred_at)}{l.reference ? ` · ref ${l.reference}` : ''} · {l.status.replace(/_/g, ' ')}
                    </Typography>
                  </Box>
                  <Typography sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: (l.direction === 'advance_to_farmer' || l.direction === 'deduction_from_farmer') ? 'error.main' : 'text.primary' }}>
                    {(l.direction === 'advance_to_farmer' || l.direction === 'deduction_from_farmer') ? '− ' : l.direction === 'credit_to_farmer' ? '+ ' : ''}{formatUGX(l.amount_ugx)}
                  </Typography>
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      {obligations.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Credit & advances</Typography>
          <Paper>
            {obligations.map((o, i) => (
              <Box key={o.id}>
                {i > 0 && <Divider />}
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 2, alignItems: { sm: 'center' } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{o.kind === 'outright_credit' ? 'Outright credit' : 'Consignment advance'}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {o.hub_name}{o.commodity_name ? ` · ${o.commodity_name}` : ''}{o.lot_code ? ` · ${o.lot_code}` : ''} · {dateOnly(o.created_at)}
                      {o.reference ? ` · ${o.reference}` : ''}
                    </Typography>
                    {o.note && <Typography variant="body2" color="text.secondary">{o.note}</Typography>}
                  </Box>
                  <Box sx={{ textAlign: { sm: 'right' } }}>
                    <Typography sx={{ fontWeight: 600 }}>{formatUGX(o.principal_ugx)}</Typography>
                    <Typography variant="body2" color="text.secondary">Outstanding {formatUGX(o.outstanding_ugx)}</Typography>
                    <Chip size="small" label={o.status.replace(/_/g, ' ')} color={o.status === 'settled' ? 'success' : o.status === 'cancelled' ? 'default' : 'warning'} />
                  </Box>
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Payments to you</Typography>
        {payouts.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">No payments yet.</Typography>
          </Paper>
        ) : (
          <Paper>
            {payouts.map((p, i) => {
              const chip = statusChip[p.status]
              return (
                <Box key={p.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{formatUGX(p.amount_ugx)}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {p.method === 'bank' ? 'To your bank account' : 'To your Mobile Money'}
                        {p.status === 'paid' && p.paid_at
                          ? ` · sent ${dateOnly(p.paid_at)}`
                          : ` · asked for ${dateOnly(p.requested_at)}`}
                      </Typography>
                      {p.status === 'paid' && p.reference && (
                        <Typography variant="body2" sx={{ mt: 0.5 }}>
                          Reference <strong>{p.reference}</strong> — quote this if the money has not arrived.
                        </Typography>
                      )}
                      {p.status === 'cancelled' && (
                        <Typography variant="body2" color="text.secondary">
                          Cancelled{p.cancel_reason ? `: ${p.cancel_reason}` : ''}. No money was sent.
                        </Typography>
                      )}
                    </Box>
                    <Chip size="small" label={chip.label} color={chip.color} />
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Your deliveries</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Produce you delivered on consignment, and how much of it is still at the hub. Luba buys it
          out of consignment, at the price agreed, and that is what creates the money owed to you.
        </Typography>
        {deliveries.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">No deliveries recorded yet.</Typography>
          </Paper>
        ) : (
          <Paper>
            {deliveries.map((d, i) => (
              <Box key={d.lot_code}>
                {i > 0 && <Divider />}
                <Box sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>
                      {d.commodity}{d.quality_grade ? ` · grade ${d.quality_grade}` : ''}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {dateOnly(d.received_at)}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {d.hub} · {d.lot_code}
                  </Typography>
                  <Stack direction="row" spacing={3} sx={{ mt: 1, flexWrap: 'wrap' }}>
                    <Figure label="Accepted" value={formatKg(d.accepted_grams)} />
                    <Figure label="Still at the hub" value={formatKg(d.held_grams)} />
                    <Figure
                      label="Agreed price"
                      value={d.price_per_kg === null ? 'Not agreed yet' : `${formatUGX(d.price_per_kg)}/kg`}
                      muted={d.price_per_kg === null}
                    />
                  </Stack>
                </Box>
              </Box>
            ))}
          </Paper>
        )}
      </section>
    </Stack>
  )
}

function Figure({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" component="div">{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 600 }} color={muted ? 'text.secondary' : undefined}>
        {value}
      </Typography>
    </Box>
  )
}
