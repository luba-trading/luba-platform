import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControlLabel, LinearProgress, MenuItem, Paper, Stack, Switch, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatUGX } from '../../lib/format'

type Channel = 'investor_retail' | 'bulk_buyer' | 'farmer_purchase' | 'export' | 'institutional' | 'other'
type PricingMode = 'fixed_price' | 'margin_percent' | 'margin_flat' | 'discount_percent'
type Basis = 'buy_price' | 'sell_price' | 'farmer_price'

interface Commodity { id: string; name: string }
interface Farmer { id: string; full_name: string }

interface PricingRule {
  id: string
  channel: Channel
  commodity_id: string | null
  commodity_name: string | null
  farmer_id: string | null
  farmer_name: string | null
  counterparty_label: string | null
  min_quantity_kg: number
  max_quantity_kg: number | null
  pricing_mode: PricingMode
  fixed_price_per_kg_ugx: number | null
  margin_percent: number | null
  margin_flat_ugx: number | null
  discount_percent: number | null
  basis: Basis | null
  priority: number
  is_active: boolean
  effective_from: string
  effective_to: string | null
  note: string | null
}

interface QuoteResult {
  rule_id: string | null
  channel: string
  commodity_name: string
  quantity_kg: number
  resolved_price_per_kg_ugx: number | null
  pricing_mode: string
  basis: string | null
  basis_price_per_kg_ugx: number | null
  rule_note: string | null
  counterparty_label: string | null
}

const CHANNELS: { value: Channel; label: string }[] = [
  { value: 'investor_retail', label: 'Investor retail' },
  { value: 'bulk_buyer', label: 'Bulk buyer' },
  { value: 'farmer_purchase', label: 'Farmer purchase' },
  { value: 'export', label: 'Export' },
  { value: 'institutional', label: 'Institutional' },
  { value: 'other', label: 'Other' },
]

const MODES: { value: PricingMode; label: string }[] = [
  { value: 'fixed_price', label: 'Fixed price' },
  { value: 'margin_percent', label: 'Margin % (over basis)' },
  { value: 'margin_flat', label: 'Flat margin (UGX over basis)' },
  { value: 'discount_percent', label: 'Discount % (from basis)' },
]

const BASES: { value: Basis; label: string }[] = [
  { value: 'buy_price', label: 'Investor buy price' },
  { value: 'sell_price', label: 'Investor sell/buy-back price' },
  { value: 'farmer_price', label: 'Farmer price' },
]

const channelLabel = (v: string) => CHANNELS.find((c) => c.value === v)?.label ?? v

function ruleSummary(r: PricingRule) {
  if (r.pricing_mode === 'fixed_price') return `${formatUGX(r.fixed_price_per_kg_ugx ?? 0)}/kg fixed`
  if (r.pricing_mode === 'margin_percent') return `+${r.margin_percent ?? 0}% over ${r.basis ?? 'basis'}`
  if (r.pricing_mode === 'margin_flat') return `+${formatUGX(r.margin_flat_ugx ?? 0)}/kg over ${r.basis ?? 'basis'}`
  if (r.pricing_mode === 'discount_percent') return `${r.discount_percent ?? 0}% discount from ${r.basis ?? 'basis'}`
  return r.pricing_mode
}

export default function PricingRules() {
  const [rules, setRules] = useState<PricingRule[]>([])
  const [commodities, setCommodities] = useState<Commodity[]>([])
  const [farmers, setFarmers] = useState<Farmer[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Partial<PricingRule> | null>(null)
  const [quote, setQuote] = useState<QuoteResult | null>(null)
  const [quoteBusy, setQuoteBusy] = useState(false)
  const [quoteForm, setQuoteForm] = useState({ channel: 'bulk_buyer' as Channel, commodity_id: '', quantity_kg: '100', farmer_id: '' })

  const fetchAll = useCallback(async () => {
    const [r, c, f] = await Promise.all([
      supabase.rpc('list_pricing_rules'),
      supabase.from('commodities').select('id,name').order('name'),
      supabase.from('farmers').select('id,full_name').order('full_name'),
    ])
    return { r, c, f }
  }, [])

  const apply = useCallback(({ r, c, f }: Awaited<ReturnType<typeof fetchAll>>) => {
    setError(r.error?.message ?? c.error?.message ?? f.error?.message ?? null)
    setRules((r.data ?? []) as PricingRule[])
    const cs = (c.data ?? []) as Commodity[]
    setCommodities(cs)
    setFarmers((f.data ?? []) as Farmer[])
    setQuoteForm((q) => ({ ...q, commodity_id: q.commodity_id || cs[0]?.id || '' }))
    setLoading(false)
  }, [])

  const load = useCallback(async () => apply(await fetchAll()), [fetchAll, apply])

  useEffect(() => {
    let active = true
    void fetchAll().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [fetchAll, apply])

  const runQuote = async () => {
    if (!quoteForm.commodity_id) { setError('Choose a commodity for the quote.'); return }
    setQuoteBusy(true); setError(null)
    const { data, error: e } = await supabase.rpc('quote_commodity_price', {
      _channel: quoteForm.channel,
      _commodity_id: quoteForm.commodity_id,
      _quantity_kg: Number(quoteForm.quantity_kg),
      _farmer_id: quoteForm.farmer_id || null,
    })
    setQuoteBusy(false)
    if (e) { setError(e.message); return }
    setQuote((((data ?? []) as QuoteResult[])[0]) ?? null)
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Typography variant="h2" component="h2">Pricing rules</Typography>
        <Typography color="text.secondary">
          Configure commercial pricing channels, quantity tiers, margins, and agreement-specific rules. Quotes resolve the best matching active rule for a channel, commodity, quantity, and optional farmer agreement.
        </Typography>
      </Box>

      <Stack direction="row" spacing={1}>
        <Button variant="contained" onClick={() => setEditing({
          channel: 'bulk_buyer', pricing_mode: 'fixed_price', min_quantity_kg: 0, priority: 100, is_active: true,
          effective_from: new Date().toISOString().slice(0, 10),
        })}>New rule</Button>
      </Stack>

      <Paper sx={{ p: 2.5 }}>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Quote tester</Typography>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ alignItems: { md: 'center' } }}>
          <TextField select label="Channel" value={quoteForm.channel} onChange={(e) => setQuoteForm({ ...quoteForm, channel: e.target.value as Channel })} sx={{ minWidth: 180 }}>
            {CHANNELS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
          </TextField>
          <TextField select label="Commodity" value={quoteForm.commodity_id} onChange={(e) => setQuoteForm({ ...quoteForm, commodity_id: e.target.value })} sx={{ minWidth: 180 }}>
            {commodities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
          </TextField>
          <TextField label="Quantity (kg)" value={quoteForm.quantity_kg} onChange={(e) => setQuoteForm({ ...quoteForm, quantity_kg: e.target.value })} sx={{ width: 140 }} />
          <TextField select label="Farmer (optional)" value={quoteForm.farmer_id} onChange={(e) => setQuoteForm({ ...quoteForm, farmer_id: e.target.value })} sx={{ minWidth: 180 }}>
            <MenuItem value="">None</MenuItem>
            {farmers.map((f) => <MenuItem key={f.id} value={f.id}>{f.full_name}</MenuItem>)}
          </TextField>
          <Button variant="outlined" onClick={() => void runQuote()} disabled={quoteBusy}>{quoteBusy ? '...' : 'Get quote'}</Button>
        </Stack>
        {quote && (
          <Alert severity="info" sx={{ mt: 2 }}>
            {quote.commodity_name} / {channelLabel(quote.channel)} / {quote.quantity_kg} kg → <b>{quote.resolved_price_per_kg_ugx != null ? `${formatUGX(quote.resolved_price_per_kg_ugx)}/kg` : 'No base price available'}</b>
            {' '}({quote.pricing_mode}{quote.basis ? `, basis ${quote.basis}${quote.basis_price_per_kg_ugx != null ? ` ${formatUGX(quote.basis_price_per_kg_ugx)}` : ''}` : ''})
            {quote.rule_note ? ` · ${quote.rule_note}` : ''}
          </Alert>
        )}
      </Paper>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Rules</Typography>
        {rules.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No pricing rules yet. Add rules for channels, quantity tiers, margins, or agreement-specific pricing.</Typography></Paper>
        ) : (
          <Paper>
            {rules.map((r, i) => (
              <Box key={r.id}>
                {i > 0 && <Divider />}
                <Stack direction={{ xs: 'column', md: 'row' }} spacing={1} sx={{ p: 2, alignItems: { md: 'center' } }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>
                      {channelLabel(r.channel)} · {r.commodity_name ?? 'All commodities'} · {ruleSummary(r)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      Qty {r.min_quantity_kg}–{r.max_quantity_kg ?? '∞'} kg · priority {r.priority}
                      {r.farmer_name ? ` · farmer ${r.farmer_name}` : ''}
                      {r.counterparty_label ? ` · ${r.counterparty_label}` : ''}
                      {r.effective_to ? ` · until ${r.effective_to}` : ` · from ${r.effective_from}`}
                      {r.note ? ` · ${r.note}` : ''}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                    <Chip size="small" label={r.is_active ? 'Active' : 'Inactive'} color={r.is_active ? 'success' : 'default'} />
                    <Button size="small" onClick={() => setEditing(r)}>Edit</Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {editing && (
        <RuleDialog
          initial={editing}
          commodities={commodities}
          farmers={farmers}
          onClose={() => setEditing(null)}
          onDone={() => { setEditing(null); void load() }}
        />
      )}
    </Stack>
  )
}

function RuleDialog({ initial, commodities, farmers, onClose, onDone }: {
  initial: Partial<PricingRule>
  commodities: Commodity[]
  farmers: Farmer[]
  onClose: () => void
  onDone: () => void
}) {
  const [channel, setChannel] = useState<Channel>((initial.channel as Channel) ?? 'bulk_buyer')
  const [commodityId, setCommodityId] = useState(initial.commodity_id ?? '')
  const [farmerId, setFarmerId] = useState(initial.farmer_id ?? '')
  const [counterparty, setCounterparty] = useState(initial.counterparty_label ?? '')
  const [minQty, setMinQty] = useState(String(initial.min_quantity_kg ?? 0))
  const [maxQty, setMaxQty] = useState(initial.max_quantity_kg == null ? '' : String(initial.max_quantity_kg))
  const [mode, setMode] = useState<PricingMode>((initial.pricing_mode as PricingMode) ?? 'fixed_price')
  const [fixedPrice, setFixedPrice] = useState(initial.fixed_price_per_kg_ugx == null ? '' : String(initial.fixed_price_per_kg_ugx))
  const [marginPct, setMarginPct] = useState(initial.margin_percent == null ? '' : String(initial.margin_percent))
  const [marginFlat, setMarginFlat] = useState(initial.margin_flat_ugx == null ? '' : String(initial.margin_flat_ugx))
  const [discountPct, setDiscountPct] = useState(initial.discount_percent == null ? '' : String(initial.discount_percent))
  const [basis, setBasis] = useState<Basis | ''>((initial.basis as Basis) ?? '')
  const [priority, setPriority] = useState(String(initial.priority ?? 100))
  const [isActive, setIsActive] = useState(initial.is_active ?? true)
  const [effectiveFrom, setEffectiveFrom] = useState(initial.effective_from ?? new Date().toISOString().slice(0, 10))
  const [effectiveTo, setEffectiveTo] = useState(initial.effective_to ?? '')
  const [note, setNote] = useState(initial.note ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const needsBasis = mode !== 'fixed_price'
  const num = (s: string) => { const n = Number(s); return Number.isFinite(n) ? n : null }
  const int = (s: string) => { const n = Number(String(s).replace(/[,\s]/g, '')); return Number.isInteger(n) ? n : null }

  const save = async () => {
    setError(null)
    if (needsBasis && !basis) { setError('Choose a basis price for margin/discount rules.'); return }
    if (mode === 'fixed_price' && (int(fixedPrice) == null || (int(fixedPrice) ?? 0) <= 0)) { setError('Enter a fixed price.'); return }
    if (mode === 'margin_percent' && num(marginPct) == null) { setError('Enter a margin percent.'); return }
    if (mode === 'margin_flat' && int(marginFlat) == null) { setError('Enter a flat margin (UGX).'); return }
    if (mode === 'discount_percent' && num(discountPct) == null) { setError('Enter a discount percent.'); return }
    setBusy(true)
    const { error: e } = await supabase.rpc('upsert_pricing_rule', {
      _id: initial.id ?? null,
      _channel: channel,
      _commodity_id: commodityId || null,
      _farmer_id: farmerId || null,
      _counterparty_label: counterparty.trim() || null,
      _min_quantity_kg: num(minQty) ?? 0,
      _max_quantity_kg: maxQty.trim() === '' ? null : num(maxQty),
      _pricing_mode: mode,
      _fixed_price_per_kg_ugx: mode === 'fixed_price' ? int(fixedPrice) : null,
      _margin_percent: mode === 'margin_percent' ? num(marginPct) : null,
      _margin_flat_ugx: mode === 'margin_flat' ? int(marginFlat) : null,
      _discount_percent: mode === 'discount_percent' ? num(discountPct) : null,
      _basis: needsBasis ? basis : null,
      _priority: int(priority) ?? 100,
      _is_active: isActive,
      _effective_from: effectiveFrom || null,
      _effective_to: effectiveTo || null,
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>{initial.id ? 'Edit pricing rule' : 'New pricing rule'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Channel" value={channel} onChange={(e) => setChannel(e.target.value as Channel)} fullWidth>
              {CHANNELS.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
            </TextField>
            <TextField select label="Commodity (optional)" value={commodityId} onChange={(e) => setCommodityId(e.target.value)} fullWidth>
              <MenuItem value="">All commodities</MenuItem>
              {commodities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Agreement farmer (optional)" value={farmerId} onChange={(e) => setFarmerId(e.target.value)} fullWidth>
              <MenuItem value="">None</MenuItem>
              {farmers.map((f) => <MenuItem key={f.id} value={f.id}>{f.full_name}</MenuItem>)}
            </TextField>
            <TextField label="Counterparty/agreement label (optional)" value={counterparty} onChange={(e) => setCounterparty(e.target.value)} fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Min quantity (kg)" value={minQty} onChange={(e) => setMinQty(e.target.value)} fullWidth />
            <TextField label="Max quantity (kg, blank = no max)" value={maxQty} onChange={(e) => setMaxQty(e.target.value)} fullWidth />
            <TextField label="Priority (lower wins)" value={priority} onChange={(e) => setPriority(e.target.value)} fullWidth />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField select label="Pricing mode" value={mode} onChange={(e) => setMode(e.target.value as PricingMode)} fullWidth>
              {MODES.map((m) => <MenuItem key={m.value} value={m.value}>{m.label}</MenuItem>)}
            </TextField>
            {needsBasis && (
              <TextField select label="Basis price" value={basis} onChange={(e) => setBasis(e.target.value as Basis)} fullWidth>
                {BASES.map((b) => <MenuItem key={b.value} value={b.value}>{b.label}</MenuItem>)}
              </TextField>
            )}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            {mode === 'fixed_price' && <TextField label="Fixed price (UGX/kg)" value={fixedPrice} onChange={(e) => setFixedPrice(e.target.value)} fullWidth />}
            {mode === 'margin_percent' && <TextField label="Margin percent (+/-)" value={marginPct} onChange={(e) => setMarginPct(e.target.value)} fullWidth />}
            {mode === 'margin_flat' && <TextField label="Flat margin (UGX/kg, +/-)" value={marginFlat} onChange={(e) => setMarginFlat(e.target.value)} fullWidth />}
            {mode === 'discount_percent' && <TextField label="Discount percent" value={discountPct} onChange={(e) => setDiscountPct(e.target.value)} fullWidth />}
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label="Effective from" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
            <TextField label="Effective to (optional)" type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
          </Stack>
          <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} fullWidth multiline minRows={2} />
          <FormControlLabel control={<Switch checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />} label="Active" />
          <Typography variant="body2" color="text.secondary">
            Rules match by channel + commodity + quantity range + optional farmer agreement. More specific rules win (farmer-specific, commodity-specific, then priority).
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy}>{busy ? 'Saving…' : 'Save rule'}</Button>
      </DialogActions>
    </Dialog>
  )
}
