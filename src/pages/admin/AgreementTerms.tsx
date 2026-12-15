import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Paper,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { usePrompt } from '../../components/usePrompt'
import type { AgreementTermOption, SupplyArrangement } from '../../lib/types'

type Field = AgreementTermOption['field']
type Settlement = NonNullable<AgreementTermOption['settlement']>
interface Commodity { id: string; name: string }

const SECTIONS: { field: Field; title: string; hint: string; noun: string }[] = [
  { field: 'payment', title: 'Payment terms', noun: 'payment',
    hint: 'What the hub manager picks for how the farmer is paid. The choice decides what the delivery does: a credit option raises the credit request for admin approval.' },
  { field: 'quality', title: 'Quality terms', noun: 'quality',
    hint: 'Written on the lot as the agreed quality. An option can apply to one commodity or to all of them.' },
  { field: 'delivery', title: 'Delivery terms', noun: 'delivery',
    hint: 'Written on the lot as how the stock reaches the hub.' },
]

const SETTLEMENT_LABEL: Record<Settlement, string> = {
  immediate: 'Paid on delivery',
  credit: 'On credit',
  after_sale: 'Paid after the sale',
  advance_then_sale: 'Advance, then paid after the sale',
}
/** A payment option only makes sense with the arrangement it belongs to; the database enforces the same pairs. */
const SETTLEMENTS_FOR: Record<SupplyArrangement, Settlement[]> = {
  outright: ['immediate', 'credit'],
  consignment: ['after_sale', 'advance_then_sale'],
}
const ARRANGEMENT_LABEL: Record<SupplyArrangement, string> = { outright: 'Outright purchase', consignment: 'Consignment' }

const friendly = (message: string) =>
  /duplicate|agreement_term_options_label_uidx/i.test(message)
    ? 'An option with that name already exists in this list.'
    : message

/** Admins maintain the dropdown choices that hub managers see when they record a delivery. */
export default function AgreementTerms() {
  const [options, setOptions] = useState<AgreementTermOption[]>([])
  const [commodities, setCommodities] = useState<Commodity[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [dialog, setDialog] = useState<{ field: Field; option: AgreementTermOption | null } | null>(null)
  const { ask, promptDialog } = usePrompt()

  const fetchAll = useCallback(async () => {
    const [o, c] = await Promise.all([
      supabase.rpc('list_agreement_term_options', { _include_inactive: true }),
      supabase.from('commodities').select('id,name').order('name'),
    ])
    return { o, c }
  }, [])
  const apply = useCallback(({ o, c }: Awaited<ReturnType<typeof fetchAll>>) => {
    setError(o.error?.message ?? c.error?.message ?? null)
    setOptions((o.data ?? []) as AgreementTermOption[])
    setCommodities((c.data ?? []) as Commodity[])
    setLoading(false)
  }, [])
  const load = useCallback(async () => apply(await fetchAll()), [fetchAll, apply])
  useEffect(() => {
    let live = true
    void fetchAll().then((d) => { if (live) apply(d) })
    return () => { live = false }
  }, [fetchAll, apply])

  const setActive = async (o: AgreementTermOption, active: boolean) => {
    if (!active) {
      const ok = await ask(`Retire "${o.label}"?`, 'Retire', [])
      if (!ok) return
    }
    setError(null)
    const { error: e } = await supabase.rpc('set_agreement_term_option_active', { _id: o.id, _active: active })
    if (e) { setError(friendly(e.message)); return }
    await load()
  }

  const save = async (args: Record<string, unknown>): Promise<string | null> => {
    const { error: e } = await supabase.rpc('save_agreement_term_option', args)
    if (e) return friendly(e.message)
    await load()
    return null
  }

  return (
    <Stack spacing={3}>
      <div>
        <Typography variant="h5">Agreement terms</Typography>
        <Typography variant="body2" color="text.secondary">
          The choices on the Receive delivery form. Options are retired, never deleted, so lots already recorded keep their wording.
          &ldquo;Other (specify)&rdquo; is always offered so a delivery is never blocked.
        </Typography>
      </div>
      {error && <Alert severity="error">{error}</Alert>}
      {loading && <LinearProgress />}

      {!loading && SECTIONS.map((s) => {
        const rows = options.filter((o) => o.field === s.field)
        return (
          <Stack key={s.field} spacing={1} component="section" aria-label={s.title}>
            <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <Typography variant="h6" component="h3">{s.title}</Typography>
                <Typography variant="body2" color="text.secondary">{s.hint}</Typography>
              </div>
              <Button variant="contained" size="small" sx={{ flexShrink: 0 }}
                onClick={() => setDialog({ field: s.field, option: null })}>
                Add {s.noun} option
              </Button>
            </Stack>
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Option</TableCell>
                    <TableCell>Offered for</TableCell>
                    {s.field === 'payment' && <TableCell>What it does</TableCell>}
                    {s.field === 'quality' && <TableCell>Commodity</TableCell>}
                    <TableCell align="right">Order</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.length === 0 && (
                    <TableRow><TableCell colSpan={7}><Typography variant="body2" color="text.secondary">No options yet.</Typography></TableCell></TableRow>
                  )}
                  {rows.map((o) => (
                    <TableRow key={o.id} sx={o.is_active ? undefined : { opacity: 0.6 }}>
                      <TableCell>{o.label}</TableCell>
                      <TableCell>{o.arrangement ? ARRANGEMENT_LABEL[o.arrangement] : 'Both'}</TableCell>
                      {s.field === 'payment' && (
                        <TableCell>
                          {o.is_other ? 'Hub manager describes it' : o.settlement ? SETTLEMENT_LABEL[o.settlement] : ''}
                          {o.settlement === 'credit' && o.credit_days ? ` (${o.credit_days} days)` : ''}
                        </TableCell>
                      )}
                      {s.field === 'quality' && <TableCell>{o.commodity_name ?? 'All commodities'}</TableCell>}
                      <TableCell align="right">{o.sort_order}</TableCell>
                      <TableCell>
                        {o.is_other
                          ? <Chip size="small" color="info" label="Always on" />
                          : <Chip size="small" color={o.is_active ? 'success' : 'default'} label={o.is_active ? 'Active' : 'Retired'} />}
                      </TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        <Button size="small" onClick={() => setDialog({ field: s.field, option: o })}>
                          {o.is_other ? 'Move' : 'Edit'}
                        </Button>
                        {!o.is_other && (o.is_active
                          ? <Button size="small" color="error" onClick={() => void setActive(o, false)}>Retire</Button>
                          : <Button size="small" onClick={() => void setActive(o, true)}>Restore</Button>)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Stack>
        )
      })}

      {dialog && (
        <OptionDialog field={dialog.field} option={dialog.option} commodities={commodities}
          onClose={() => setDialog(null)} onSave={save} />
      )}
      {promptDialog}
    </Stack>
  )
}

function OptionDialog({ field, option, commodities, onClose, onSave }: {
  field: Field
  option: AgreementTermOption | null
  commodities: Commodity[]
  onClose: () => void
  onSave: (args: Record<string, unknown>) => Promise<string | null>
}) {
  const editing = option !== null
  // What an existing option is, and does, is fixed once lots have used it: only its name, days and place move.
  const orderOnly = !!option?.is_other
  const [label, setLabel] = useState(option?.label ?? '')
  const [arrangement, setArrangement] = useState<SupplyArrangement | ''>(option?.arrangement ?? (field === 'payment' ? 'outright' : ''))
  const [commodityId, setCommodityId] = useState(option?.commodity_id ?? '')
  const [settlement, setSettlement] = useState<Settlement | ''>(option?.settlement ?? '')
  const [days, setDays] = useState(option?.credit_days ? String(option.credit_days) : '')
  const [order, setOrder] = useState(String(option?.sort_order ?? 100))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const choices = arrangement ? SETTLEMENTS_FOR[arrangement] : []
  const isCredit = settlement === 'credit'
  const daysNum = Number(days)
  const badDays = isCredit && !(Number.isInteger(daysNum) && daysNum >= 1 && daysNum <= 365)
  const badOrder = order.trim() === '' || !Number.isInteger(Number(order))
  const ready = (orderOnly || label.trim() !== '')
    && (field !== 'payment' || editing || (arrangement !== '' && settlement !== ''))
    && !badDays && !badOrder

  const changeArrangement = (a: SupplyArrangement | '') => {
    setArrangement(a)
    if (settlement && (!a || !SETTLEMENTS_FOR[a].includes(settlement))) setSettlement('')
  }

  const submit = async () => {
    setBusy(true); setError(null)
    const message = await onSave({
      _id: option?.id ?? null,
      _field: field,
      _arrangement: arrangement || null,
      _commodity_id: field === 'quality' && commodityId ? commodityId : null,
      _label: label.trim(),
      _settlement: field === 'payment' ? settlement || null : null,
      _credit_days: isCredit ? daysNum : null,
      _sort_order: Number(order),
    })
    setBusy(false)
    if (message) setError(message)
    else onClose()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{editing ? `Edit ${orderOnly ? 'order of ' : ''}${field} option` : `Add ${field} option`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {orderOnly && (
            <Alert severity="info">&ldquo;Other (specify)&rdquo; keeps its name and stays on. You can only move it in the list.</Alert>
          )}
          {!orderOnly && (
            <TextField label="Name" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus
              helperText="What the hub manager sees in the dropdown." />
          )}
          {!orderOnly && (field === 'payment' || !editing) && (
            <TextField select label="Offered for" value={arrangement} disabled={editing}
              onChange={(e) => changeArrangement(e.target.value as SupplyArrangement | '')}
              helperText={field === 'payment' ? 'Payment terms belong to one arrangement.' : undefined}>
              {field !== 'payment' && <MenuItem value="">Both</MenuItem>}
              <MenuItem value="outright">{ARRANGEMENT_LABEL.outright}</MenuItem>
              <MenuItem value="consignment">{ARRANGEMENT_LABEL.consignment}</MenuItem>
            </TextField>
          )}
          {!orderOnly && field === 'quality' && (
            <TextField select label="Commodity" value={commodityId} disabled={editing}
              onChange={(e) => setCommodityId(e.target.value)}>
              <MenuItem value="">All commodities</MenuItem>
              {commodities.map((c) => <MenuItem key={c.id} value={c.id}>{c.name}</MenuItem>)}
            </TextField>
          )}
          {!orderOnly && field === 'payment' && (
            <TextField select label="What it does" value={settlement} disabled={editing || !arrangement}
              onChange={(e) => setSettlement(e.target.value as Settlement)}
              helperText={editing
                ? 'This cannot be changed. Retire the option and add a new one.'
                : 'Choosing it makes the delivery do this. A credit option raises a credit request for approval.'}>
              {choices.map((s) => <MenuItem key={s} value={s}>{SETTLEMENT_LABEL[s]}</MenuItem>)}
            </TextField>
          )}
          {!orderOnly && isCredit && (
            <TextField label="Credit days" type="number" value={days} onChange={(e) => setDays(e.target.value)}
              error={badDays && days !== ''} helperText="The credit falls due this many days after delivery (1 to 365)." />
          )}
          <TextField label="Order" type="number" value={order} onChange={(e) => setOrder(e.target.value)}
            error={badOrder} helperText="Lower numbers come first. “Other (specify)” sits at 900." />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" disabled={!ready || busy} onClick={() => void submit()}>
          {editing ? 'Save changes' : 'Add option'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
