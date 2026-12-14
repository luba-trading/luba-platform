import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, MenuItem, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatKg, formatUGX, parseKgToGrams } from '../../../lib/format'
import type { HubPayable } from '../../../lib/types'

/** Buying produce out of consignment: choose how much, and the debt appears. */
export default function BuyOutDialog({ lots, onClose, onDone }: { lots: HubPayable[]; onClose: () => void; onDone: () => void }) {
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
