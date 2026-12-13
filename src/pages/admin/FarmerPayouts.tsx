import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { useAuth } from '../../auth/AuthProvider'
import { dateTime, formatKg, formatUGX, parseAmount, parseKgToGrams } from '../../lib/format'
import type { FarmerPayout, HubPayable } from '../../lib/types'
import type { FarmerObligation, FarmerDisbursementRequest } from '../../lib/types'

interface OutrightCreditRequest {
  id: string
  lot_code: string
  farmer_name: string
  hub_name: string
  commodity_name: string | null
  amount_ugx: number
  due_date: string | null
  note: string | null
  reference: string | null
  status: 'pending' | 'approved' | 'cancelled'
  requested_by_name: string | null
  requested_at: string
  approved_by_name: string | null
  cancel_reason: string | null
}


/** One farmer's total debt: what they are owed across every lot still in consignment. */
export interface FarmerTotal {
  farmer_id: string
  farmer_name: string
  phone: string | null
  hub_name: string
  grams_held: number
  priced_grams: number
  owed_ugx: number
  unpriced_lots: number
  account_balance: number
}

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
  const { session } = useAuth()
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
        <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Owed to farmers</Typography>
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
                        <Button variant="contained" size="small"
                          onClick={() => setActing({ p, action: 'approve' })}>Approve</Button>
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
                    <Button variant="contained" size="small" onClick={() => setActingDisbursement({ r: d, action: 'approve' })}>Approve</Button>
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
                    <Button variant="contained" size="small" onClick={() => setActingCredit({ r, action: 'approve' })}>Approve</Button>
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
            <Button variant="outlined" onClick={() => { const id = window.prompt('Outright lot ID (UUID) to request credit terms for:'); if(!id) return; const due=window.prompt('Due date (YYYY-MM-DD, optional):','') ?? ''; const ref=window.prompt('Reference (optional):','') ?? ''; void (async()=>{ const {error}=await supabase.rpc('request_outright_credit',{_lot_id:id.trim(), _due_date: due.trim()||null, _note:'Requested from admin payouts', _reference: ref.trim()||null}); if(error) setError(error.message); else { setError(null); void reload(); } })(); }}>Request outright credit</Button>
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
          onDone={() => { setShowAdjustment(false); void reload() }}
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
    </Stack>
  )
}

/** Asking for one farmer's money to go out. The amount is capped at what is owed. */
export function RequestDialog({ farmer: f, onClose, onDone }: { farmer: FarmerTotal; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(String(f.account_balance))
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState(f.phone ?? '')
  const [bankName, setBankName] = useState('')
  const [accountName, setAccountName] = useState(f.farmer_name)
  const [accountNumber, setAccountNumber] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const value = parseAmount(amount)
  const tooMuch = value !== null && value > f.account_balance
  const detailsMissing = method === 'mobile_money'
    ? number.trim() === ''
    : bankName.trim() === '' || accountName.trim() === '' || accountNumber.trim() === ''
  const ready = value !== null && value > 0 && !tooMuch && !detailsMissing

  const submit = async () => {
    if (value === null) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('request_farmer_payout', {
      _client_request_id: crypto.randomUUID(),
      _farmer_id: f.farmer_id,
      _amount_ugx: value,
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_name: method === 'bank' ? accountName.trim() : null,
      _bank_account_number: method === 'bank' ? accountNumber.trim() : null,
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Pay {f.farmer_name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <Alert severity="info">
            {formatUGX(f.account_balance)} is owed for produce already bought out of consignment.
            Another admin has to approve before money leaves.
          </Alert>
          <TextField
            label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)}
            inputMode="numeric" autoFocus required
            error={tooMuch || (value === null && amount.trim() !== '')}
            helperText={
              tooMuch ? `That is more than the ${formatUGX(f.account_balance)} owed.`
                : value === null && amount.trim() !== '' ? 'Whole shillings only.'
                : `Up to ${formatUGX(f.account_balance)}`
            }
          />
          <TextField select label="Send by" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')}>
            <MenuItem value="mobile_money">Mobile Money</MenuItem>
            <MenuItem value="bank">Bank transfer</MenuItem>
          </TextField>
          {method === 'mobile_money' ? (
            <>
              <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')}>
                <MenuItem value="MTN">MTN</MenuItem>
                <MenuItem value="AIRTEL">Airtel</MenuItem>
              </TextField>
              <TextField label="Mobile Money number" value={number} onChange={(e) => setNumber(e.target.value)}
                inputMode="tel" required helperText="Check this with the farmer before sending." />
            </>
          ) : (
            <>
              <TextField label="Bank" value={bankName} onChange={(e) => setBankName(e.target.value)} required />
              <TextField label="Account name" value={accountName} onChange={(e) => setAccountName(e.target.value)} required />
              <TextField label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} required />
            </>
          )}
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} helperText="Why this amount — the farmer sees it." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Requesting…' : 'Request payout'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

/** Buying produce out of consignment: choose how much, and the debt appears. */
function BuyOutDialog({ lots, onClose, onDone }: { lots: HubPayable[]; onClose: () => void; onDone: () => void }) {
  const [lotId, setLotId] = useState(lots[0]?.lot_id ?? '')
  const lot = lots.find((l) => l.lot_id === lotId)
  const [kg, setKg] = useState('')
  const [commissionPct, setCommissionPct] = useState('0')
  const [commissionNote, setCommissionNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const grams = parseKgToGrams(kg)
  const tooMuch = grams !== null && lot !== undefined && grams > lot.held_grams
  const commissionPercent = Number(commissionPct)
  const badCommission = !Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 100
  const grossUgx = (grams !== null && grams > 0 && lot?.price_per_kg && !tooMuch)
    ? Math.floor((grams * lot.price_per_kg + 500) / 1000)
    : null
  const commissionUgx = grossUgx !== null && !badCommission && commissionPercent > 0
    ? Math.round(grossUgx * commissionPercent / 100)
    : 0
  const netUgx = grossUgx !== null ? grossUgx - commissionUgx : null
  const ready = grams !== null && grams > 0 && !tooMuch && !badCommission

  const pick = (id: string) => { setLotId(id); setKg('') }

  const submit = async () => {
    if (grams === null) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('buy_out_consignment', {
      _lot_id: lotId,
      _grams: grams,
      _note: null,
      _commission_percent: badCommission ? 0 : commissionPercent,
      _commission_note: commissionNote.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Buy out of consignment</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <DialogContentText>
            The produce becomes the platform&apos;s and the farmer becomes a creditor for the agreed
            price. An optional commission/handling deduction can be applied atomically.
          </DialogContentText>
          <TextField select label="Lot" value={lotId} onChange={(e) => pick(e.target.value)}>
            {lots.map((l) => (
              <MenuItem key={l.lot_id} value={l.lot_id}>
                {l.farmer_name} · {l.commodity} · {formatKg(l.held_grams)} · {l.lot_code}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="Quantity (kg)" value={kg} onChange={(e) => setKg(e.target.value)}
            inputMode="decimal" autoFocus
            error={tooMuch}
            helperText={
              tooMuch ? `Only ${formatKg(lot?.held_grams ?? 0)} is held in this lot.`
                : lot?.price_per_kg ? `At ${formatUGX(lot.price_per_kg)}/kg` : ' '
            }
          />
          <TextField
            label="Commission (%)"
            value={commissionPct}
            onChange={(e) => setCommissionPct(e.target.value)}
            inputMode="decimal"
            error={badCommission}
            helperText={badCommission ? 'Enter 0 to 100.' : 'Optional. Deducted from farmer payable as a settlement adjustment.'}
          />
          {commissionPercent > 0 && !badCommission && (
            <TextField
              label="Commission note (optional)"
              value={commissionNote}
              onChange={(e) => setCommissionNote(e.target.value)}
            />
          )}
          {grossUgx !== null && netUgx !== null && (
            <Alert severity="info">
              Gross owed to {lot?.farmer_name}: {formatUGX(grossUgx)}
              {commissionUgx > 0 ? ` · commission ${formatUGX(commissionUgx)} (${commissionPercent}%) · net payable ${formatUGX(netUgx)}` : '.'}
            </Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Saving…' : 'Buy out'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

type Action = 'approve' | 'paid' | 'cancel'

const copy: Record<Action, { title: string; button: string; field: string; required: boolean }> = {
  approve: { title: 'Approve this payout?', button: 'Approve', field: 'Note (optional)', required: false },
  paid: { title: 'Record the transfer', button: 'Mark as sent', field: 'Mobile Money or bank reference', required: true },
  cancel: { title: 'Cancel this payout?', button: 'Cancel payout', field: 'Why is it being cancelled', required: true },
}

function ActionDialog({ payout: p, action, onClose, onDone, onStale, me }: {
  payout: FarmerPayout; action: Action; onClose: () => void; onDone: () => void; onStale: () => void; me?: string
}) {
  const c = copy[action]
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const explain: Record<Action, string> = {
    approve: `Only approve once you have confirmed ${p.destination} belongs to ${p.farmer_name}.`,
    paid: `Send ${formatUGX(p.amount_ugx)} to ${p.destination} first, then enter the reference the network gave you. This records the money as gone.`,
    cancel: 'The request disappears from the queue. Nothing has been paid, so no money moves.',
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    const value = text.trim() || null
    const { error: e } = action === 'approve'
      ? await supabase.rpc('approve_farmer_payout', { _payout_id: p.id, _note: value })
      : action === 'paid'
        ? await supabase.rpc('complete_farmer_payout', { _payout_id: p.id, _reference: value, _note: null })
        : await supabase.rpc('cancel_farmer_payout', { _payout_id: p.id, _reason: value })
    setBusy(false)
    if (e) {
      if (/already|not approved|not requested/i.test(e.message)) onStale()
      return setError(e.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{c.title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            {formatUGX(p.amount_ugx)} to {p.farmer_name} · {p.destination}. {explain[action]}
          </DialogContentText>
          {action === 'paid' && me && p.paid_by_name === null && p.approved_by_name !== null && (
            <Alert severity="info">
              Approved by {p.approved_by_name}. A second pair of eyes has seen this; recording the
              reference is what makes the money actually leave.
            </Alert>
          )}
          <TextField
            label={c.field} value={text} onChange={(e) => setText(e.target.value)} autoFocus
            multiline={action === 'cancel'} minRows={action === 'cancel' ? 2 : undefined}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button
          variant="contained" color={action === 'cancel' ? 'error' : 'primary'}
          onClick={() => void submit()} disabled={busy || (c.required && text.trim() === '')}
        >
          {busy ? 'Saving…' : c.button}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function RecordAdvanceDialog({ farmers, onClose, onDone }: {
  farmers: FarmerTotal[]
  onClose: () => void
  onDone: () => void
}) {
  const [farmerId, setFarmerId] = useState(farmers[0]?.farmer_id ?? '')
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState('')
  const [bankName, setBankName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const ugx = Number(amount)
    if (!farmerId) { setError('Choose a farmer.'); return }
    if (!Number.isFinite(ugx) || ugx <= 0) { setError('Enter a valid amount.'); return }
    if (!reference.trim()) { setError('Enter the payment reference.'); return }
    if (method === 'mobile_money' && (!network || !number.trim())) { setError('Mobile money network and number are required.'); return }
    if (method === 'bank' && (!bankName.trim() || !accountNumber.trim())) { setError('Bank name and account number are required.'); return }
    setBusy(true); setError(null)
    const { data: farmerRows } = await supabase.from('farmers').select('hub_id').eq('id', farmerId).maybeSingle()
    const hubId = (farmerRows as { hub_id: string | null } | null)?.hub_id
    if (!hubId) { setBusy(false); setError('Farmer hub not found.'); return }
    const { error: e } = await supabase.rpc('request_consignment_advance', {
      _farmer_id: farmerId,
      _hub_id: hubId,
      _amount_ugx: Math.round(ugx),
      _lot_id: null,
      _due_date: null,
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_number: method === 'bank' ? accountNumber.trim() : null,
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
          <Alert severity="info">
            An advance is cash paid to the farmer before sale. This creates a request — a different admin must approve it before money moves and the obligation is recorded.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="Farmer" value={farmerId} onChange={(e) => setFarmerId(e.target.value)} fullWidth>
            {farmers.map((f) => <MenuItem key={f.farmer_id} value={f.farmer_id}>{f.farmer_name}</MenuItem>)}
          </TextField>
          <TextField label="Amount (UGX)" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} fullWidth />
          <TextField select label="Method" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')} fullWidth>
            <MenuItem value="mobile_money">Mobile money</MenuItem>
            <MenuItem value="bank">Bank</MenuItem>
          </TextField>
          {method === 'mobile_money' ? (
            <>
              <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')} fullWidth>
                <MenuItem value="MTN">MTN</MenuItem>
                <MenuItem value="AIRTEL">Airtel</MenuItem>
              </TextField>
              <TextField label="Mobile number" value={number} onChange={(e) => setNumber(e.target.value)} fullWidth />
            </>
          ) : (
            <>
              <TextField label="Bank name" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth />
              <TextField label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} fullWidth />
            </>
          )}
          <TextField label="Payment reference" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth required />
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy}>{busy ? 'Saving…' : 'Submit request'}</Button>
      </DialogActions>
    </Dialog>
  )
}

function RequestObligationPaymentDialog({ obligation, onClose, onDone }: {
  obligation: FarmerObligation
  onClose: () => void
  onDone: () => void
}) {
  const [amount, setAmount] = useState(String(obligation.outstanding_ugx ?? ''))
  const [method, setMethod] = useState<'mobile_money' | 'bank'>('mobile_money')
  const [network, setNetwork] = useState<'MTN' | 'AIRTEL'>('MTN')
  const [number, setNumber] = useState('')
  const [bankName, setBankName] = useState('')
  const [accountNumber, setAccountNumber] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    const ugx = Number(amount)
    if (!Number.isFinite(ugx) || ugx <= 0) { setError('Enter a valid amount.'); return }
    if (ugx > obligation.outstanding_ugx) { setError('Amount exceeds outstanding balance.'); return }
    if (!reference.trim()) { setError('Enter the payment reference.'); return }
    if (method === 'mobile_money' && (!network || !number.trim())) { setError('Mobile money network and number are required.'); return }
    if (method === 'bank' && (!bankName.trim() || !accountNumber.trim())) { setError('Bank name and account number are required.'); return }
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('request_farmer_obligation_payment', {
      _obligation_id: obligation.id,
      _amount_ugx: Math.round(ugx),
      _method: method,
      _momo_network: method === 'mobile_money' ? network : null,
      _momo_number: method === 'mobile_money' ? number.trim() : null,
      _bank_name: method === 'bank' ? bankName.trim() : null,
      _bank_account_number: method === 'bank' ? accountNumber.trim() : null,
      _reference: reference.trim(),
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Request obligation payment</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            This creates a payment request for a second admin to approve. Money does not move until approval.
          </Alert>
          <Typography variant="body2" color="text.secondary">
            {obligation.farmer_name} · {obligation.kind === 'outright_credit' ? 'Outright credit' : 'Obligation'} · outstanding {formatUGX(obligation.outstanding_ugx)}
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label="Amount (UGX)" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} fullWidth />
          <TextField select label="Method" value={method} onChange={(e) => setMethod(e.target.value as 'mobile_money' | 'bank')} fullWidth>
            <MenuItem value="mobile_money">Mobile money</MenuItem>
            <MenuItem value="bank">Bank</MenuItem>
          </TextField>
          {method === 'mobile_money' ? (
            <>
              <TextField select label="Network" value={network} onChange={(e) => setNetwork(e.target.value as 'MTN' | 'AIRTEL')} fullWidth>
                <MenuItem value="MTN">MTN</MenuItem>
                <MenuItem value="AIRTEL">Airtel</MenuItem>
              </TextField>
              <TextField label="Mobile number" value={number} onChange={(e) => setNumber(e.target.value)} fullWidth />
            </>
          ) : (
            <>
              <TextField label="Bank name" value={bankName} onChange={(e) => setBankName(e.target.value)} fullWidth />
              <TextField label="Account number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} fullWidth />
            </>
          )}
          <TextField label="Payment reference" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth required />
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy}>{busy ? 'Saving…' : 'Submit request'}</Button>
      </DialogActions>
    </Dialog>
  )
}

function DisbursementActionDialog({ req, action, onClose, onDone, me }: {
  req: FarmerDisbursementRequest
  action: 'approve' | 'cancel'
  onClose: () => void
  onDone: () => void
  me?: string
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isApprove = action === 'approve'

  const submit = async () => {
    if (!isApprove && !note.trim()) { setError('Give a reason for cancelling.'); return }
    setBusy(true); setError(null)
    const { error: e } = isApprove
      ? await supabase.rpc('approve_farmer_disbursement', { _request_id: req.id, _decision_note: note.trim() || null })
      : await supabase.rpc('cancel_farmer_disbursement_request', { _request_id: req.id, _reason: note.trim() })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{isApprove ? 'Approve this disbursement?' : 'Cancel this request?'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <DialogContentText>
            {formatUGX(req.amount_ugx)} · {req.farmer_name} · {req.kind === 'consignment_advance' ? 'Consignment advance' : 'Obligation payment'}.
            {isApprove ? ' Approving will post the ledger/money movement.' : ' Nothing has moved yet.'}
          </DialogContentText>
          {isApprove && me && req.requested_by === me && (
            <Alert severity="warning">You requested this disbursement. A different admin must approve it.</Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          <TextField label={isApprove ? 'Note (optional)' : 'Reason for cancelling'} value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={isApprove ? 1 : 2} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" color={isApprove ? 'primary' : 'error'} onClick={() => void submit()} disabled={busy}>
          {busy ? 'Saving…' : (isApprove ? 'Approve' : 'Cancel request')}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
function CreditRequestActionDialog({ req, action, onClose, onDone }: {
  req: OutrightCreditRequest
  action: 'approve' | 'cancel'
  onClose: () => void
  onDone: () => void
  me?: string
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const isApprove = action === 'approve'

  const submit = async () => {
    if (!isApprove && !note.trim()) { setError('Give a reason for cancelling.'); return }
    setBusy(true); setError(null)
    const { error: e } = isApprove
      ? await supabase.rpc('approve_outright_credit', { _request_id: req.id, _decision_note: note.trim() || null })
      : await supabase.rpc('cancel_outright_credit_request', { _request_id: req.id, _reason: note.trim() })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{isApprove ? 'Approve outright credit request?' : 'Cancel outright credit request?'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <DialogContentText>
            {formatUGX(req.amount_ugx)} · {req.farmer_name} · lot {req.lot_code}{req.commodity_name ? ` (${req.commodity_name})` : ''}.
            {isApprove ? ' Approving will post the farmer obligation and ledger entry.' : ' No obligation has been posted yet.'}
          </DialogContentText>
          {isApprove && req.requested_by_name && <Alert severity="info">Requested by {req.requested_by_name}. A different admin must approve.</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label={isApprove ? 'Approval note (optional)' : 'Cancellation reason'}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            fullWidth
            multiline
            minRows={2}
            required={!isApprove}
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" color={isApprove ? 'primary' : 'error'} onClick={() => void submit()} disabled={busy || (!isApprove && !note.trim())}>
          {busy ? 'Saving…' : isApprove ? 'Approve' : 'Cancel request'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function RecordAdjustmentDialog({ farmers, onClose, onDone }: {
  farmers: FarmerTotal[]
  onClose: () => void
  onDone: () => void
}) {
  const [farmerId, setFarmerId] = useState(farmers[0]?.farmer_id ?? '')
  const [kind, setKind] = useState<'commission'|'handling_fee'|'quality_discount'|'other_deduction'|'other_credit'>('commission')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [reference, setReference] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const amountUgx = Number(String(amount).replace(/[,\s]/g, ''))
  const ready = farmerId && Number.isInteger(amountUgx) && amountUgx > 0 && description.trim() !== ''

  const submit = async () => {
    if (!ready) return
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('record_farmer_settlement_adjustment', {
      _farmer_id: farmerId,
      _kind: kind,
      _amount_ugx: amountUgx,
      _description: description.trim(),
      _lot_id: null,
      _hub_id: null,
      _reference: reference.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Record settlement adjustment</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            Deductions reduce the farmer payable balance (commission/fees/discounts). Credits increase it. This posts a ledger adjustment.
          </Alert>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="Farmer" value={farmerId} onChange={(e) => setFarmerId(e.target.value)} fullWidth>
            {farmers.map((f) => <MenuItem key={f.farmer_id} value={f.farmer_id}>{f.farmer_name}</MenuItem>)}
          </TextField>
          <TextField select label="Type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} fullWidth>
            <MenuItem value="commission">Commission (deduction)</MenuItem>
            <MenuItem value="handling_fee">Handling fee (deduction)</MenuItem>
            <MenuItem value="quality_discount">Quality discount (deduction)</MenuItem>
            <MenuItem value="other_deduction">Other deduction</MenuItem>
            <MenuItem value="other_credit">Other credit (adds to farmer)</MenuItem>
          </TextField>
          <TextField label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" fullWidth />
          <TextField label="Description" value={description} onChange={(e) => setDescription(e.target.value)} fullWidth required />
          <TextField label="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} fullWidth />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>{busy ? 'Saving…' : 'Record adjustment'}</Button>
      </DialogActions>
    </Dialog>
  )
}

interface FarmerSettlementStatement {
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
  settlement_deductions_ugx: number
  settlement_credits_ugx: number
  settlement_adjustments_net_ugx: number
  net_amount_due_to_farmer_ugx: number
}

interface FarmerSettlementLine {
  occurred_at: string
  line_kind: string
  description: string
  amount_ugx: number
  direction: string
  status: string
  reference: string | null
}

function FarmerStatementDialog({ farmer, onClose }: { farmer: FarmerTotal; onClose: () => void }) {
  const [stmt, setStmt] = useState<FarmerSettlementStatement | null>(null)
  const [lines, setLines] = useState<FarmerSettlementLine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      const [s, l] = await Promise.all([
        supabase.rpc('get_farmer_settlement_statement', { _farmer_id: farmer.farmer_id }),
        supabase.rpc('list_farmer_settlement_lines', { _farmer_id: farmer.farmer_id, _limit: 100 }),
      ])
      if (!active) return
      setError((s.error ?? l.error)?.message ?? null)
      setStmt(((s.data ?? []) as FarmerSettlementStatement[])[0] ?? null)
      setLines((l.data ?? []) as FarmerSettlementLine[])
      setLoading(false)
    })()
    return () => { active = false }
  }, [farmer.farmer_id])

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Settlement statement — {farmer.farmer_name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {loading && <LinearProgress />}
          {error && <Alert severity="error">{error}</Alert>}
          {stmt && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>Final payable (posted ledger balance)</Typography>
              <Typography variant="h4" sx={{ mb: 2 }}>{formatUGX(stmt.net_amount_due_to_farmer_ugx)}</Typography>
              <Stack spacing={0.75}>
                <Typography variant="body2">Outright credit recorded: <b>{formatUGX(stmt.outright_credit_recorded_ugx)}</b> · paid {formatUGX(stmt.outright_credit_paid_ugx)} · outstanding {formatUGX(stmt.outright_credit_outstanding_ugx)}</Typography>
                <Typography variant="body2">Consignment advances taken: <b>{formatUGX(stmt.consignment_advances_taken_ugx)}</b> · recovered {formatUGX(stmt.consignment_advances_recovered_ugx)} · outstanding {formatUGX(stmt.consignment_advance_outstanding_ugx)}</Typography>
                <Typography variant="body2">Consignment stock value (priced, still held): <b>{formatUGX(stmt.consignment_priced_value_ugx)}</b>{stmt.consignment_unpriced_lots > 0 ? ` (${stmt.consignment_unpriced_lots} lot(s) not priced yet)` : ''}</Typography>
                <Typography variant="body2">Settlement deductions (commissions/charges/discounts): <b>{formatUGX(stmt.settlement_deductions_ugx ?? 0)}</b></Typography>
                <Typography variant="body2">Settlement credits (adjustments): <b>{formatUGX(stmt.settlement_credits_ugx ?? 0)}</b></Typography>
                <Typography variant="body2">Adjustments net (credits − deductions): <b>{formatUGX(stmt.settlement_adjustments_net_ugx ?? 0)}</b></Typography>
                <Typography variant="body2">Farmer payouts paid (all time): <b>{formatUGX(stmt.farmer_payouts_paid_ugx)}</b></Typography>
              </Stack>
              <Alert severity="info" sx={{ mt: 2 }}>
                Net due is the posted <b>farmer payable ledger balance</b> (source of truth). It reflects outright credits recorded, consignment buyouts, advance disbursements/recoveries, payments, and recorded settlement adjustments. Consignment stock value becomes payable when bought out/sold and settled.
              </Alert>
            </Paper>
          )}

          <Box>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Statement lines</Typography>
            {lines.length === 0 && !loading ? (
              <Typography variant="body2" color="text.secondary">No settlement activity recorded.</Typography>
            ) : (
              <Paper variant="outlined">
                {lines.map((l, i) => (
                  <Box key={`${l.occurred_at}-${l.line_kind}-${i}`}>
                    {i > 0 && <Divider />}
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 1.5, alignItems: { sm: 'center' } }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.description}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {new Date(l.occurred_at).toLocaleString()}{l.reference ? ` · ref ${l.reference}` : ''} · {l.status.replace(/_/g, ' ')} · {l.line_kind.replace(/_/g, ' ')}
                        </Typography>
                      </Box>
                      <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: (l.direction === 'advance_to_farmer' || l.direction === 'deduction_from_farmer') ? 'error.main' : 'text.primary' }}>
                        {(l.direction === 'advance_to_farmer' || l.direction === 'deduction_from_farmer') ? '− ' : l.direction === 'credit_to_farmer' ? '+ ' : ''}{formatUGX(l.amount_ugx)}
                      </Typography>
                    </Stack>
                  </Box>
                ))}
              </Paper>
            )}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
