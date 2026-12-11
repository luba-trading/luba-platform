import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { formatKg, formatUGX, parseKgToGrams, valueOf } from '../../lib/format'
import type { HubPayable } from '../../lib/types'

interface Props {
  payable: HubPayable
  onClose: () => void
  onDone: () => void
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Kampala' })

/**
 * Agreeing what a consignment lot is owed, per kg.
 *
 * A re-price needs a reason: an earlier price is on the record, and changing it
 * silently is how a farmer ends up disputing a settlement they never agreed to.
 * The reason is stored on the price row and shown to the admin reviewing it.
 */
export default function FarmerPriceDialog({ payable, onClose, onDone }: Props) {
  const existing = payable.price_per_kg !== null
  const [perKg, setPerKg] = useState(existing ? String(payable.price_per_kg) : '')
  const [effectiveFrom, setEffectiveFrom] = useState(today())
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const price = parseKgToGrams(perKg)   // parses "2,500" → 2500, and rejects junk
  const problem =
    perKg.trim() === '' ? null
    : price === null || price <= 0 ? 'Enter a price above zero, in whole shillings.'
    : null
  const needsReason = existing && note.trim() === ''
  const ready = price !== null && price > 0 && !problem && !needsReason

  const submit = async () => {
    if (price === null) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('set_farmer_price', {
      _lot_id: payable.lot_id,
      _price_per_kg: price,
      _effective_from: effectiveFrom,
      _note: note.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
    onClose()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Price for {payable.farmer_name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {payable.commodity} · {formatKg(payable.held_grams)} still owed to the farmer · {payable.lot_code}
          </Typography>

          {existing && (
            <Alert severity="info">
              Currently {formatUGX(payable.price_per_kg)}/kg
              {payable.owed_ugx !== null ? `, which is ${formatUGX(payable.owed_ugx)} for what is held` : ''}.
              The earlier price stays on the record.
            </Alert>
          )}

          <TextField
            label="Price per kg (UGX)" value={perKg} onChange={(e) => setPerKg(e.target.value)}
            inputMode="numeric" autoFocus error={!!problem}
            helperText={problem ?? (price ? `That is ${formatUGX(valueOf(payable.held_grams, price))} for what is held` : ' ')}
          />
          <TextField
            label="Applies from" type="date" value={effectiveFrom}
            onChange={(e) => setEffectiveFrom(e.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today() } }}
            helperText="Back-date this to cover an earlier settlement period."
          />
          <TextField
            label={existing ? 'Why is the price changing?' : 'Note (optional)'}
            value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2} required={existing}
            error={needsReason}
            helperText={needsReason ? 'Required — the farmer can see this reason.' : ' '}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !ready}>
          {busy ? 'Saving…' : existing ? 'Change price' : 'Set price'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
