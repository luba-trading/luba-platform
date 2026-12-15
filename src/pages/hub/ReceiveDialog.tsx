import { useEffect, useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack,
  TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatKg, formatUGX, parseKgToGrams } from '../../lib/format'
import RegisterFarmerDialog from './RegisterFarmerDialog'
import type { AgreementTermOption, Farmer, Hub, SupplyArrangement } from '../../lib/types'
import type { CommodityOption } from './Hub'

// Mount only while open (see Hub) so each delivery gets a fresh form and request id.
interface Props { hub: Hub; commodities: CommodityOption[]; onClose: () => void; onDone: () => void }

export default function ReceiveDialog({ hub, commodities, onClose, onDone }: Props) {
  // One id per form: a double tap or retry returns the same lot instead of recording it twice.
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [farmers, setFarmers] = useState<Farmer[]>([])
  const [commodityId, setCommodityId] = useState(commodities[0]?.id ?? '')
  const [arrangement, setArrangement] = useState<SupplyArrangement>('outright')
  const [options, setOptions] = useState<AgreementTermOption[]>([])
  const [optionsLoaded, setOptionsLoaded] = useState(false)
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [paymentTermId, setPaymentTermId] = useState('')
  const [paymentOther, setPaymentOther] = useState('')
  const [otherSettlement, setOtherSettlement] = useState<'immediate' | 'credit' | ''>('')
  const [dueDate, setDueDate] = useState('')
  const [qualityTermId, setQualityTermId] = useState('')
  const [qualityOther, setQualityOther] = useState('')
  const [deliveryTermId, setDeliveryTermId] = useState('')
  const [deliveryOther, setDeliveryOther] = useState('')
  const [farmerId, setFarmerId] = useState('')
  const [accepted, setAccepted] = useState('')
  const [quarantined, setQuarantined] = useState('')
  const [rejected, setRejected] = useState('')
  const [reason, setReason] = useState('')
  const [grade, setGrade] = useState('')
  const [price, setPrice] = useState('')
  const [reference, setReference] = useState('')
  const [agreementReference, setAgreementReference] = useState('')
  const [agreementNotes, setAgreementNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lotCode, setLotCode] = useState<string | null>(null)
  const [registering, setRegistering] = useState(false)
  const [quoteHint, setQuoteHint] = useState<string | null>(null)
  const [quoteBusy, setQuoteBusy] = useState(false)

  useEffect(() => {
    let active = true
    void supabase.rpc('list_farmers').then(({ data }) => { if (active) setFarmers((data ?? []) as Farmer[]) })
    return () => { active = false }
  }, [])

  // Payment terms are required; a failed option lookup must block new deliveries.
  useEffect(() => {
    let active = true
    void supabase.rpc('list_agreement_term_options').then(({ data, error: e }) => {
      if (!active) return
      setOptionsLoaded(true)
      if (e) setOptionsError(e.message)
      else setOptions((data ?? []) as AgreementTermOption[])
    })
    return () => { active = false }
  }, [])

  // A farmer registered from here is added to the list and picked straight away.
  const farmerRegistered = async (id: string) => {
    const { data } = await supabase.rpc('list_farmers')
    setFarmers((data ?? []) as Farmer[])
    setFarmerId(id)
  }

  const kg = (s: string) => (s.trim() === '' ? 0 : parseKgToGrams(s))
  const a = kg(accepted), q = kg(quarantined), r = kg(rejected)
  const badQty = a === null || q === null || r === null
  const total = badQty ? 0 : a + q + r
  const priceUgx = price.trim() === '' ? null : Number(price.replace(/[,\s]/g, ''))
  const badPrice = priceUgx !== null && !(Number.isSafeInteger(priceUgx) && priceUgx > 0)

  // Each dropdown only offers what applies to this delivery. A stale pick (the hub manager
  // switched arrangement or commodity afterwards) simply stops matching and counts as not chosen.
  const payOptions = options.filter((o) => o.field === 'payment' && o.arrangement === arrangement)
  const qualityOptions = options.filter((o) => o.field === 'quality'
    && (o.arrangement === null || o.arrangement === arrangement)
    && (o.commodity_id === null || o.commodity_id === commodityId))
  const deliveryOptions = options.filter((o) => o.field === 'delivery' && (o.arrangement === null || o.arrangement === arrangement))
  const payOpt = payOptions.find((o) => o.id === paymentTermId)
  const qualityOpt = qualityOptions.find((o) => o.id === qualityTermId)
  const deliveryOpt = deliveryOptions.find((o) => o.id === deliveryTermId)

  // What the chosen payment term does. The database acts on it: a credit term raises the credit request itself.
  const settlement = !payOpt ? null
    : payOpt.is_other ? (arrangement === 'outright' ? (otherSettlement || null) : 'after_sale')
    : payOpt.settlement
  const outrightCredit = arrangement === 'outright' && settlement === 'credit'
  const otherPayOutright = !!payOpt?.is_other && arrangement === 'outright'

  const ready = !!commodityId && !badQty && total > 0 && !badPrice
    && !!payOpt
    && (!payOpt?.is_other || paymentOther.trim() !== '')
    && (!otherPayOutright || otherSettlement !== '')
    && (!qualityOpt?.is_other || qualityOther.trim() !== '')
    && (!deliveryOpt?.is_other || deliveryOther.trim() !== '')
    && (r === 0 || reason.trim() !== '')
    && (arrangement === 'outright' || farmerId !== '')
    && (!outrightCredit || (!!farmerId && priceUgx !== null))

  const suggestPrice = async () => {
    if (!commodityId) return
    setQuoteBusy(true); setQuoteHint(null)
    const qtyKg = total > 0 ? total / 1000 : 1
    const { data, error: e } = await supabase.rpc('quote_commodity_price', {
      _channel: 'farmer_purchase',
      _commodity_id: commodityId,
      _quantity_kg: qtyKg,
      _farmer_id: farmerId || null,
    })
    setQuoteBusy(false)
    if (e) { setQuoteHint(`Quote failed: ${e.message}`); return }
    const q = ((data ?? []) as { resolved_price_per_kg_ugx: number | null; pricing_mode: string; basis: string | null; rule_note: string | null }[])[0]
    if (!q || q.resolved_price_per_kg_ugx == null) { setQuoteHint('No farmer price/rule available for this commodity.'); return }
    setPrice(String(q.resolved_price_per_kg_ugx))
    const parts = [`Suggested ${formatUGX(q.resolved_price_per_kg_ugx)}/kg (${q.pricing_mode}${q.basis ? `, ${q.basis}` : ''})`]
    if (q.rule_note) parts.push(q.rule_note)
    setQuoteHint(parts.join(' · '))
  }

  const submit = async () => {
    setBusy(true)
    setError(null)
    const { data, error: e } = await supabase.rpc('receive_delivery', {
      _client_request_id: clientRequestId, _hub_id: hub.id, _commodity_id: commodityId, _arrangement: arrangement,
      _accepted_grams: a, _quarantined_grams: q, _rejected_grams: r,
      _farmer_id: farmerId || null, _quality_grade: grade || null, _rejection_reason: reason || null,
      _farmer_price_per_kg: arrangement === 'outright' ? priceUgx : null, _reference: reference || null,
      _agreement_reference: agreementReference || null,
      _quality_terms: qualityOpt ? termText(qualityOpt, qualityOther) : null,
      _delivery_terms: deliveryOpt ? termText(deliveryOpt, deliveryOther) : null,
      _agreement_notes: agreementNotes || null,
      _payment_term_id: payOpt?.id ?? null,
      _payment_other_text: payOpt?.is_other ? paymentOther.trim() : null,
      _other_settlement: otherPayOutright ? otherSettlement : null,
      _other_due_date: otherPayOutright && otherSettlement === 'credit' && dueDate ? dueDate : null,
    })
    if (e) { setBusy(false); return setError(e.message) }
    // A credit term has already raised its credit request inside receive_delivery.
    const lot = data as { lot_code: string }
    setBusy(false)
    setLotCode(lot.lot_code + (outrightCredit ? ' (credit request submitted for admin approval)' : ''))
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Receive delivery at {hub.name}</DialogTitle>
      <DialogContent>
        {lotCode ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            Recorded as lot <b>{lotCode}</b>. Write this code on the bags.
            {q ? ' The quarantined quantity waits for an admin decision.' : ''}
            {outrightCredit ? ' Outright credit terms were recorded for this lot.' : ''}
          </Alert>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            <TextField select label="Commodity" value={commodityId} onChange={(e) => setCommodityId(e.target.value)}>
              {commodities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>

            <ToggleButtonGroup exclusive fullWidth color="primary" value={arrangement}
              onChange={(_, v: SupplyArrangement | null) => v && setArrangement(v)}>
              <ToggleButton value="outright">Bought by Luba</ToggleButton>
              <ToggleButton value="consignment">Consignment</ToggleButton>
            </ToggleButtonGroup>

            <TextField select label={(arrangement === 'consignment' || outrightCredit) ? 'Farmer (owner)' : 'Farmer (optional)'}
              value={farmerId} onChange={(e) => setFarmerId(e.target.value)}
              helperText={farmers.length === 0 ? 'No farmers are registered yet.' : (outrightCredit ? 'Required for credit terms.' : ' ')}>
              {arrangement === 'outright' && !outrightCredit && <MenuItem value=""><em>Not recorded</em></MenuItem>}
              {farmers.map((f) => (
                <MenuItem key={f.id} value={f.id}>
                  {[f.full_name, f.phone, f.village].filter(Boolean).join(' · ')}
                </MenuItem>
              ))}
            </TextField>
            <Button size="small" onClick={() => setRegistering(true)} sx={{ alignSelf: 'flex-start', mt: -1.5 }}>
              Farmer not listed? Register them
            </Button>

            <Typography variant="body2" color="text.secondary">Weigh everything delivered and split it by inspection result (kg).</Typography>
            <Stack direction="row" spacing={1.5}>
              <TextField label="Accepted" value={accepted} onChange={(e) => setAccepted(e.target.value)}
                inputMode="decimal" error={a === null} autoFocus />
              <TextField label="Quarantined" value={quarantined} onChange={(e) => setQuarantined(e.target.value)}
                inputMode="decimal" error={q === null} />
              <TextField label="Rejected" value={rejected} onChange={(e) => setRejected(e.target.value)}
                inputMode="decimal" error={r === null} />
            </Stack>
            {total > 0 && <Typography variant="body2">Delivered: <b>{formatKg(total)}</b></Typography>}
            {!!r && (
              <TextField label="Why was some rejected?" value={reason} onChange={(e) => setReason(e.target.value)} />
            )}

            <Stack direction="row" spacing={1.5}>
              <TextField label="Grade (optional)" value={grade} onChange={(e) => setGrade(e.target.value)} sx={{ flex: 1 }} />
              {arrangement === 'outright' && (
                <TextField label="Agreed price (UGX/kg)" value={price} onChange={(e) => setPrice(e.target.value)}
                  inputMode="numeric" error={badPrice} sx={{ flex: 1 }} />
              )}
            </Stack>
            {arrangement === 'outright' && (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Button size="small" variant="text" onClick={() => void suggestPrice()} disabled={quoteBusy || !commodityId}>
                  {quoteBusy ? 'Checking…' : 'Suggest farmer price'}
                </Button>
                <Typography variant="caption" color="text.secondary">Uses farmer pricing rules / current farmer price.</Typography>
              </Stack>
            )}
            {quoteHint && arrangement === 'outright' && <Alert severity="info">{quoteHint}</Alert>}

            <Typography variant="subtitle2">Purchase agreement / terms</Typography>
            {optionsError && (
              <Alert severity="error">Payment terms could not be loaded ({optionsError}). A delivery cannot be recorded until they are available. Close and reopen this form to retry, or contact an administrator.</Alert>
            )}
            {!optionsError && optionsLoaded && payOptions.length === 0 && (
              <Alert severity="error">No payment terms are available for this arrangement. Ask an administrator to configure them.</Alert>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TextField label="Agreement reference" value={agreementReference} onChange={(e) => setAgreementReference(e.target.value)} sx={{ flex: 1 }} />
              <TermField required label="Payment terms" options={payOptions} value={payOpt?.id ?? ''} onChange={setPaymentTermId}
                otherText={paymentOther} onOtherText={setPaymentOther} otherLabel="Describe the payment terms" />
            </Stack>
            {otherPayOutright && (
              <Stack spacing={1.5}>
                <ToggleButtonGroup exclusive fullWidth color="primary" value={otherSettlement}
                  onChange={(_, v: 'immediate' | 'credit' | null) => setOtherSettlement(v ?? '')}>
                  <ToggleButton value="immediate">Paid now</ToggleButton>
                  <ToggleButton value="credit">On credit</ToggleButton>
                </ToggleButtonGroup>
                {otherSettlement === 'credit' && (
                  <TextField label="Due date (optional)" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                )}
              </Stack>
            )}
            {outrightCredit && (
              <Alert severity="info">
                A credit request will be submitted with this delivery (amount owed = accepted kg × agreed price).
                A different admin must approve it before the obligation is posted. A farmer and agreed price are required.
                {payOpt && !payOpt.is_other && payOpt.credit_days ? ` Due in ${payOpt.credit_days} days.` : ''}
              </Alert>
            )}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
              <TermField label="Quality terms" options={qualityOptions} value={qualityOpt?.id ?? ''} onChange={setQualityTermId}
                otherText={qualityOther} onOtherText={setQualityOther} otherLabel="Describe the quality terms" />
              <TermField label="Delivery terms" options={deliveryOptions} value={deliveryOpt?.id ?? ''} onChange={setDeliveryTermId}
                otherText={deliveryOther} onOtherText={setDeliveryOther} otherLabel="Describe the delivery terms" />
            </Stack>
            <TextField label="Agreement notes" value={agreementNotes} onChange={(e) => setAgreementNotes(e.target.value)} multiline minRows={2} />
            <TextField label="Delivery note or weighbridge ref (optional)" value={reference}
              onChange={(e) => setReference(e.target.value)} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{lotCode ? 'Close' : 'Cancel'}</Button>
        {!lotCode && (
          <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
            {busy ? 'Recording…' : 'Record delivery'}
          </Button>
        )}
      </DialogActions>
      {registering && (
        <RegisterFarmerDialog hub={hub} onClose={() => setRegistering(false)} onRegistered={(id) => void farmerRegistered(id)} />
      )}
    </Dialog>
  )
}

/** What goes on the lot for a quality or delivery term: the label, or what the hub manager typed under "Other". */
function termText(o: AgreementTermOption, other: string): string {
  return o.is_other ? `Other: ${other.trim()}` : o.label
}

/** A dropdown of admin-managed options; "Other (specify)" reveals a text box so nobody is blocked mid-delivery. */
function TermField({ label, options, value, onChange, otherText, onOtherText, otherLabel, required = false }: {
  label: string; options: AgreementTermOption[]; value: string; onChange: (id: string) => void
  otherText: string; onOtherText: (t: string) => void; otherLabel: string; required?: boolean
}) {
  const chosen = options.find((o) => o.id === value)
  return (
    <Stack spacing={1.5} sx={{ flex: 1 }}>
      <TextField select label={label} value={value} required={required} onChange={(e) => onChange(e.target.value)}
        disabled={options.length === 0}>
        <MenuItem value=""><em>{required ? 'Choose payment terms' : 'Not specified'}</em></MenuItem>
        {options.map((o) => <MenuItem key={o.id} value={o.id}>{o.label}</MenuItem>)}
      </TextField>
      {chosen?.is_other && (
        <TextField label={otherLabel} value={otherText} onChange={(e) => onOtherText(e.target.value)} />
      )}
    </Stack>
  )
}
