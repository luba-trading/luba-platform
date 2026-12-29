import { usePrompt } from '../../components/usePrompt'
import { useCallback, useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { dateTime, formatKg, formatUGX } from '../../lib/format'
import type { FarmerPayout, HubPayable } from '../../lib/types'
import type { FarmerObligation, FarmerDisbursementRequest } from '../../lib/types'
import type { OutrightCreditRequest, FarmerTotal } from './farmer-payouts/types'
import FarmerDirectoryDialog from '../../components/FarmerDirectoryDialog'
import RequestDialog from './farmer-payouts/RequestDialog'
import BuyOutDialog from './farmer-payouts/BuyOutDialog'
import ActionDialog from './farmer-payouts/ActionDialog'
import AdvanceRecoveries from './farmer-payouts/AdvanceRecoveries'
import ObligationCancellations from './farmer-payouts/ObligationCancellations'
import AdjustmentApprovals from './farmer-payouts/AdjustmentApprovals'
import RecordAdvanceDialog from './farmer-payouts/RecordAdvanceDialog'
import RequestObligationPaymentDialog from './farmer-payouts/RequestObligationPaymentDialog'
import DisbursementActionDialog from './farmer-payouts/DisbursementActionDialog'
import CreditRequestActionDialog from './farmer-payouts/CreditRequestActionDialog'
import RecordAdjustmentDialog from './farmer-payouts/RecordAdjustmentDialog'
import FarmerStatementDialog from './farmer-payouts/FarmerStatementDialog'
import type { Action } from './farmer-payouts/ActionDialog'

async function loadAll() {
  const [q, t, lots, ob, dr, cr] = await Promise.all([
    supabase.rpc('list_farmer_payouts'),
    supabase.rpc('get_farmer_payables'),
    supabase.rpc('list_hub_consignment_payables'),
    supabase.rpc('list_farmer_obligations', { _limit: 50 }),
    supabase.rpc('list_farmer_disbursement_requests'),
    supabase.rpc('list_outright_credit_requests'),
  ])
  return {
    error: (q.error ?? t.error ?? lots.error ?? ob.error ?? dr.error ?? cr.error)?.message ?? null,
    payouts: (q.data ?? []) as FarmerPayout[],
    totals: (t.data ?? []) as FarmerTotal[],
    lots: (lots.data ?? []) as HubPayable[],
    obligations: (ob.data ?? []) as FarmerObligation[],
    disbursements: (dr.data ?? []) as FarmerDisbursementRequest[],
    creditRequests: (cr.data ?? []) as OutrightCreditRequest[],
  }
}

const statusChip: Record<FarmerPayout['status'], { label: string; color: 'warning' | 'info' | 'success' | 'default' }> = {
  requested: { label: 'Waiting for approval', color: 'warning' },
  approved: { label: 'Approved, to send', color: 'info' },
  paid: { label: 'Paid', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'default' },
}

/**
 * Paying farmers.
 *
 * The screen is deliberately in three blocks, in the order the money moves:
 * what is owed (and buying produce out of consignment, which is what creates the
 * debt), then requests that need a second pair of eyes, then the payouts already
 * sitting in someone's Mobile Money. Nothing here can pay more than the ledger
 * says is owed — the database refuses — so the numbers on screen are the whole
 * truth and not a convenience.
 */
export default function FarmerPayouts() {
  const { ask, promptDialog } = usePrompt()
  const { session } = useAuth()
  const [adjustmentVersion, setAdjustmentVersion] = useState(0)
  const me = session?.user.id
  const [payouts, setPayouts] = useState<FarmerPayout[]>([])
  const [totals, setTotals] = useState<FarmerTotal[]>([])
  const [lots, setLots] = useState<HubPayable[]>([])
  const [disbursements, setDisbursements] = useState<FarmerDisbursementRequest[]>([])
  const [creditRequests, setCreditRequests] = useState<OutrightCreditRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [requesting, setRequesting] = useState<FarmerTotal | null>(null)
  const [acting, setActing] = useState<{ p: FarmerPayout; action: Action } | null>(null)
  const [buying, setBuying] = useState<HubPayable[] | null>(null)
  const [obligations, setObligations] = useState<FarmerObligation[]>([])
  const [showAdvance, setShowAdvance] = useState(false)
  const [farmerList, setFarmerList] = useState(false)
  const [showAdjustment, setShowAdjustment] = useState(false)
  const [actingDisbursement, setActingDisbursement] = useState<{ r: FarmerDisbursementRequest; action: 'approve' | 'cancel' } | null>(null)
  const [requestingObPay, setRequestingObPay] = useState<FarmerObligation | null>(null)
  const [actingCredit, setActingCredit] = useState<{ r: OutrightCreditRequest; action: 'approve' | 'cancel' } | null>(null)
  const [statementFarmer, setStatementFarmer] = useState<FarmerTotal | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadAll>>) => {
    setError(d.error)
    setPayouts(d.payouts)
    setTotals(d.totals)
    setLots(d.lots)
    setObligations(d.obligations)
    setDisbursements(d.disbursements)
    setCreditRequests(d.creditRequests)
    setLoading(false)
  }
  const reload = useCallback(async () => apply(await loadAll()), [])

  useEffect(() => {
    let active = true
    void loadAll().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [])

  const requestCredit = async () => {
    const { data, error: loadError } = await supabase.from('stock_lots')
      .select('id, lot_code, accepted_grams, hubs(name)')
      .eq('arrangement', 'outright').not('farmer_id', 'is', null).not('farmer_price_per_kg_ugx', 'is', null)
      .order('lot_code', { ascending: false }).limit(200)
    if (loadError) return setError(loadError.message)
    const lots = (data ?? []) as unknown as { id: string; lot_code: string; accepted_grams: number; hubs: { name: string } | null }[]
    if (lots.length === 0) return setError('There are no priced outright lots to record credit for.')
    const v = await ask('Request outright credit', 'Send for approval', [
      { name: 'lot', label: 'Lot', required: true,
        options: lots.map((l) => ({ value: l.id, label: `${l.lot_code} · ${l.hubs?.name ?? ''} · ${l.accepted_grams / 1000} kg` })) },
      { name: 'due', label: 'Due date (optional)', type: 'date' },
      { name: 'ref', label: 'Reference (optional)' },
    ])
    if (!v) return
    const { error: e } = await supabase.rpc('request_outright_credit', {
      _lot_id: v.lot, _due_date: v.due || null, _note: 'Requested from admin payouts', _reference: v.ref || null,
    })
    if (e) return setError(e.message)
    setError(null)
    void reload()
  }

  const open = payouts.filter((p) => p.status === 'requested' || p.status === 'approved')
  const closed = payouts.filter((p) => p.status === 'paid' || p.status === 'cancelled').slice(0, 20)
  const owed = totals.reduce((n, t) => n + t.account_balance, 0)
  // Only lots with produce still standing can be bought out.
  const buyable = lots.filter((l) => l.held_grams > 0 && l.price_per_kg !== null)

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <section>
        <Stack direction="row" sx={{ alignItems: 'center' }}>
          <Typography variant="h3" component="h2" sx={{ mb: 0.5, flex: 1 }}>Owed to farmers</Typography>
          <Button size="small" onClick={() => setFarmerList(true)}>All farmers</Button>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {owed > 0
            ? `${formatUGX(owed)} owed across ${totals.filter((t) => t.account_balance > 0).length} farmer${totals.filter((t) => t.account_balance > 0).length === 1 ? '' : 's'}.`
            : 'Nothing is owed to a farmer right now.'}
          {' '}A farmer is owed only for produce the platform has bought out of consignment, not for
          what is still standing at the hub.
        </Typography>

        {totals.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No consignment farmers at your hubs yet.</Typography></Paper>
        ) : (
          <Paper>
            {totals.map((t, i) => (
              <Box key={t.farmer_id}>
                {i > 0 && <Divider />}
                <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{t.farmer_name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {formatKg(t.grams_held)} in consignment
                      {t.unpriced_lots > 0 ? ` · ${t.unpriced_lots} lot${t.unpriced_lots === 1 ? '' : 's'} with no price` : ''}
                      {t.phone ? ` · ${t.phone}` : ''}
                    </Typography>
                    <Typography variant="body2" color={t.account_balance > 0 ? 'text.primary' : 'text.secondary'}>
                      {t.account_balance > 0 ? `${formatUGX(t.account_balance)} ready to pay` : 'Nothing owed until produce is bought out'}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Button size="small" onClick={() => setStatementFarmer(t)}>Statement</Button>
                    <Button
                      variant="contained" size="small"
                      disabled={t.account_balance <= 0}
                      onClick={() => setRequesting(t)}
                    >
                      Pay
                    </Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}

        {buyable.length > 0 && (
          <Box sx={{ mt: 1.5 }}>
            <Button onClick={() => setBuying(buyable)}>Buy produce out of consignment</Button>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Buying the produce is what turns a farmer's stock into money owed to them.
            </Typography>
          </Box>
        )}
      </section>

      {open.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Payouts in progress</Typography>
          <Paper>
            {open.map((p, i) => {
              const chip = statusChip[p.status]
              return (
                <Box key={p.id}>
                  {i > 0 && <Divider />}
                  <Stack spacing={1.5} sx={{ p: 2 }}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography sx={{ fontWeight: 600 }}>{formatUGX(p.amount_ugx)} · {p.farmer_name}</Typography>
                        <Typography variant="body2">{p.destination}</Typography>
                        <Typography variant="body2" color="text.secondary">
                          {p.hub_name} · requested {dateTime(p.requested_at)}
                          {p.requested_by_name ? ` by ${p.requested_by_name}` : ''}
                          {p.approved_by_name ? ` · approved by ${p.approved_by_name}` : ''}
                        </Typography>
                        {p.note && <Typography variant="body2" color="text.secondary">“{p.note}”</Typography>}
                      </Box>
                      <Chip size="small" label={chip.label} color={chip.color} />
                    </Stack>
                    <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                      {p.status === 'requested' && (
                        <Button variant="contained" size="small" disabled={p.requested_by === me}
                          onClick={() => setActing({ p, action: 'approve' })}>
                          {p.requested_by === me ? 'Waiting for another admin' : 'Approve'}
                        </Button>
                      )}
                      {p.status === 'approved' && (
                        <Button variant="contained" size="small"
                          onClick={() => setActing({ p, action: 'paid' })}>Mark as sent</Button>
                      )}
                      <Button color="error" size="small"
                        onClick={() => setActing({ p, action: 'cancel' })}>Cancel</Button>
                    </Stack>
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        </section>
      )}

      {closed.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recently closed</Typography>
          <Paper>
            {closed.map((p, i) => {
              const chip = statusChip[p.status]
              return (
                <Box key={p.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{formatUGX(p.amount_ugx)} · {p.farmer_name}</Typography>
                      <Typography variant="body2" color="text.secondary" noWrap>
                        {p.destination}
                        {p.status === 'paid' && p.payout_reference ? ` · ref ${p.payout_reference}` : ''}
                        {p.status === 'paid' && p.paid_by_name ? ` · sent by ${p.paid_by_name}` : ''}
                      </Typography>
                      {p.cancel_reason && (
                        <Typography variant="body2" color="text.secondary">Cancelled: {p.cancel_reason}</Typography>
                      )}
                    </Box>
                    <Chip size="small" label={chip.label} color={chip.color} />
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        </section>
      )}

      {disbursements.filter(d => d.status === 'pending').length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Disbursements awaiting approval</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Advances and obligation payments require a second admin to approve before money moves.
          </Typography>
          <Paper>
            {disbursements.filter(d => d.status === 'pending').map((d, i) => (
              <Box key={d.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>
                        {formatUGX(d.amount_ugx)} · {d.farmer_name} · {d.kind === 'consignment_advance' ? 'Consignment advance' : 'Obligation payment'}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {d.hub_name}{d.commodity_name ? ` · ${d.commodity_name}` : ''} · {d.method.replace('_',' ')} · ref {d.reference ?? '—'}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Requested {dateTime(d.requested_at)}{d.requested_by_name ? ` by ${d.requested_by_name}` : ''}
                      </Typography>
                      {d.note && <Typography variant="body2" color="text.secondary">“{d.note}”</Typography>}
                    </Box>
                    <Chip size="small" label="Waiting for approval" color="warning" />
                  </Stack>
                  <Stack direction="row" spacing={1}>
                    <Button variant="contained" size="small" disabled={d.requested_by === me} onClick={() => setActingDisbursement({ r: d, action: 'approve' })}>
                          {d.requested_by === me ? 'Waiting for another admin' : 'Approve'}
                        </Button>
                    <Button color="error" size="small" onClick={() => setActingDisbursement({ r: d, action: 'cancel' })}>Cancel</Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      {creditRequests.filter(r => r.status === 'pending').length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Outright credit requests awaiting approval</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Credit terms requested at delivery (outright purchase). A different admin must approve before the farmer obligation is posted.
          </Typography>
          <Paper>
            {creditRequests.filter(r => r.status === 'pending').map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>
                        {formatUGX(r.amount_ugx)} · {r.farmer_name} · {r.lot_code}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {r.hub_name}{r.commodity_name ? ` · ${r.commodity_name}` : ''}{r.reference ? ` · ref ${r.reference}` : ''}{r.due_date ? ` · due ${r.due_date}` : ''}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Requested {dateTime(r.requested_at)}{r.requested_by_name ? ` by ${r.requested_by_name}` : ''}
                      </Typography>
                      {r.note && <Typography variant="body2" color="text.secondary">“{r.note}”</Typography>}
                    </Box>
                    <Chip size="small" label="Waiting for approval" color="warning" />
                  </Stack>
                  <Stack direction="row" spacing={1}>
                    <Button variant="contained" size="small" disabled={r.requested_by === me} onClick={() => setActingCredit({ r, action: 'approve' })}>
                          {r.requested_by === me ? 'Waiting for another admin' : 'Approve'}
                        </Button>
                    <Button color="error" size="small" onClick={() => setActingCredit({ r, action: 'cancel' })}>Cancel</Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      <section>
        <Stack direction="row" sx={{ alignItems: 'center', mb: 1.5 }}>
          <Box sx={{ flex: 1 }}>
            <Typography variant="h3" component="h2">Farmer obligations &amp; advances</Typography>
            <Typography variant="body2" color="text.secondary">
              Outright credit terms (amount owed by Luba to farmer) and consignment advances (cash paid before sale, recovered in settlement). Disbursements require a second admin approval.
            </Typography>
          </Box>
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" onClick={() => setShowAdvance(true)} disabled={totals.length === 0}>Request advance</Button>
            <Button variant="outlined" onClick={() => void requestCredit()}>Request outright credit</Button>
            <Button variant="outlined" onClick={() => setShowAdjustment(true)} disabled={totals.length === 0}>Record adjustment</Button>
          </Stack>
        </Stack>
        {obligations.length === 0 ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No farmer obligations recorded yet.</Typography></Paper>
        ) : (
          <Paper>
            {obligations.map((o, i) => (
              <Box key={o.id}>
                {i > 0 && <Divider />}
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ p: 2, alignItems: { sm: 'center' } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {o.farmer_name} · {o.kind === 'outright_credit' ? 'Outright credit' : 'Consignment advance'}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {o.hub_name}{o.commodity_name ? ` · ${o.commodity_name}` : ''}{o.lot_code ? ` · ${o.lot_code}` : ''}
                      {o.due_date ? ` · due ${o.due_date}` : ''}
                      {o.reference ? ` · ref ${o.reference}` : ''}
                    </Typography>
                    {o.note && <Typography variant="body2" color="text.secondary">“{o.note}”</Typography>}
                  </Box>
                  <Box sx={{ textAlign: { sm: 'right' } }}>
                    <Typography sx={{ fontWeight: 600 }}>{formatUGX(o.principal_ugx)}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      settled {formatUGX(o.amount_settled_ugx)} · outstanding {formatUGX(o.outstanding_ugx)}
                    </Typography>
                    <Stack direction="row" spacing={1} sx={{ justifyContent: { sm: 'flex-end' }, mt: 0.5 }}>
                      <Chip size="small" label={o.status.replace(/_/g, ' ')} color={o.status === 'settled' ? 'success' : o.status === 'cancelled' ? 'default' : 'warning'} />
                      {o.kind === 'outright_credit' && (o.status === 'open' || o.status === 'partially_settled') && (
                        <Button size="small" variant="outlined" onClick={() => setRequestingObPay(o)}>Request payment</Button>
                      )}
                    </Stack>
                  </Box>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      <AdjustmentApprovals version={adjustmentVersion} />
      <AdvanceRecoveries />
      <ObligationCancellations />

      {farmerList && (
        <FarmerDirectoryDialog canEditPhone onClose={() => setFarmerList(false)}
          onChanged={() => void reload()} />
      )}
      {showAdvance && (
        <RecordAdvanceDialog
          farmers={totals}
          onClose={() => setShowAdvance(false)}
          onDone={() => { setShowAdvance(false); void reload() }}
        />
      )}
      {showAdjustment && (
        <RecordAdjustmentDialog
          farmers={totals}
          onClose={() => setShowAdjustment(false)}
          onDone={() => { setShowAdjustment(false); setAdjustmentVersion((v) => v + 1); void reload() }}
        />
      )}

      {requesting && (
        <RequestDialog farmer={requesting} onClose={() => setRequesting(null)}
          onDone={() => { setRequesting(null); void reload() }} />
      )}
      {buying && (
        <BuyOutDialog lots={buying} onClose={() => setBuying(null)}
          onDone={() => { setBuying(null); void reload() }} />
      )}
      {acting && (
        <ActionDialog payout={acting.p} action={acting.action} onClose={() => setActing(null)}
          onDone={() => { setActing(null); void reload() }} onStale={() => void reload()} me={me} />
      )}
      {actingDisbursement && (
        <DisbursementActionDialog req={actingDisbursement.r} action={actingDisbursement.action}
          onClose={() => setActingDisbursement(null)}
          onDone={() => { setActingDisbursement(null); void reload() }} me={me} />
      )}
      {actingCredit && (
        <CreditRequestActionDialog req={actingCredit.r} action={actingCredit.action}
          onClose={() => setActingCredit(null)}
          onDone={() => { setActingCredit(null); void reload() }} me={me} />
      )}
      {statementFarmer && (
        <FarmerStatementDialog farmer={statementFarmer} onClose={() => setStatementFarmer(null)} />
      )}
      {requestingObPay && (
        <RequestObligationPaymentDialog obligation={requestingObPay}
          onClose={() => setRequestingObPay(null)}
          onDone={() => { setRequestingObPay(null); void reload() }} />
      )}
      {promptDialog}
    </Stack>
  )
}
