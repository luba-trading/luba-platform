import { useState } from 'react'
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import type { HubLot, StockOwnerKind, StockState } from '../../lib/types'
import type { CommodityOption } from './Hub'

type Mode = 'inspection' | 'loss'

export default function QualityLossDialog({ lots, commodities, onClose, onDone }: { lots: HubLot[]; commodities: CommodityOption[]; onClose: () => void; onDone: () => void }) {
  const name = (id: string) => commodities.find((c) => c.id === id)?.name ?? 'Commodity'
  const [mode, setMode] = useState<Mode>('inspection')
  const [lotId, setLotId] = useState(lots[0]?.id ?? '')
  const [condition, setCondition] = useState('good')
  const [grade, setGrade] = useState('')
  const [actionRequired, setActionRequired] = useState('')
  const [notes, setNotes] = useState('')
  // loss
  const [ownerKind, setOwnerKind] = useState<StockOwnerKind>('luba')
  const [ownerId, setOwnerId] = useState('')
  const [state, setState] = useState<StockState>('available')
  const [grams, setGrams] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true); setError(null)
    if (mode === 'inspection') {
      if (!lotId) { setBusy(false); setError('Choose a lot.'); return }
      const { error: e } = await supabase.rpc('record_lot_quality_inspection', {
        _lot_id: lotId,
        _condition: condition,
        _quality_grade: grade.trim() || null,
        _action_required: actionRequired.trim() || null,
        _notes: notes.trim() || null,
      })
      setBusy(false)
      if (e) { setError(e.message); return }
      onDone()
      return
    }

    const g = Number(grams)
    if (!lotId) { setBusy(false); setError('Choose a lot.'); return }
    if (!Number.isFinite(g) || g <= 0) { setBusy(false); setError('Enter a positive quantity (grams).'); return }
    if (!reason.trim()) { setBusy(false); setError('Reason is required.'); return }
    if (ownerKind !== 'luba' && !ownerId.trim()) { setBusy(false); setError('Owner ID is required for farmer/investor stock.'); return }
    const { error: e } = await supabase.rpc('request_stock_loss', {
      _lot_id: lotId,
      _owner_kind: ownerKind,
      _owner_id: ownerKind === 'luba' ? null : ownerId.trim(),
      _state: state,
      _grams: Math.round(g),
      _reason: reason.trim(),
      _reference: null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    setSent(true)
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Quality / stock disposition</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {sent && <Alert severity="success">Sent for approval. The stock stays in place until another admin approves the loss.</Alert>}
          <ToggleButtonGroup exclusive value={mode} onChange={(_, v: Mode | null) => v && setMode(v)} fullWidth color="primary">
            <ToggleButton value="inspection">Quality inspection</ToggleButton>
            <ToggleButton value="loss">Request loss / damage</ToggleButton>
          </ToggleButtonGroup>

          <TextField select label="Lot" value={lotId} onChange={(e) => setLotId(e.target.value)} fullWidth>
            {lots.map((l) => (
              <MenuItem key={l.id} value={l.id}>
                {l.lot_code} · {name(l.commodity_id)} · {l.arrangement}
              </MenuItem>
            ))}
          </TextField>

          {mode === 'inspection' ? (
            <>
              <TextField select label="Condition" value={condition} onChange={(e) => setCondition(e.target.value)} fullWidth>
                {['good', 'watch', 'damaged', 'spoiled', 'infested', 'wet', 'contaminated', 'other'].map((c) => (
                  <MenuItem key={c} value={c}>{c}</MenuItem>
                ))}
              </TextField>
              <TextField label="Quality grade (optional)" value={grade} onChange={(e) => setGrade(e.target.value)} fullWidth />
              <TextField label="Action required (optional)" value={actionRequired} onChange={(e) => setActionRequired(e.target.value)} fullWidth />
              <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} fullWidth multiline minRows={2} />
            </>
          ) : (
            <>
              <Alert severity="warning">This sends a loss for approval. Stock is removed only when a different admin approves it. Use only for spoilage, damage, theft, or verified loss.</Alert>
              <TextField select label="Owner kind" value={ownerKind} onChange={(e) => setOwnerKind(e.target.value as StockOwnerKind)} fullWidth>
                <MenuItem value="luba">Luba</MenuItem>
                <MenuItem value="farmer">Farmer</MenuItem>
                <MenuItem value="investor">Investor</MenuItem>
              </TextField>
              {ownerKind !== 'luba' && (
                <TextField label={ownerKind === 'farmer' ? 'Farmer ID (UUID)' : 'Investor profile ID (UUID)'} value={ownerId} onChange={(e) => setOwnerId(e.target.value)} fullWidth />
              )}
              <TextField select label="State" value={state} onChange={(e) => setState(e.target.value as StockState)} fullWidth>
                <MenuItem value="available">Available</MenuItem>
                <MenuItem value="quarantined">Quarantined</MenuItem>
                <MenuItem value="reserved">Reserved</MenuItem>
              </TextField>
              <TextField label="Quantity (grams)" type="number" value={grams} onChange={(e) => setGrams(e.target.value)} fullWidth helperText="Enter grams (kg × 1000)." />
              <TextField label="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} fullWidth multiline minRows={2} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={sent ? onDone : onClose} disabled={busy}>{sent ? 'Close' : 'Cancel'}</Button>
        <Button variant="contained" color={mode === 'loss' ? 'error' : 'primary'} onClick={() => void submit()} disabled={busy || sent}>
          {busy ? 'Saving…' : mode === 'inspection' ? 'Record inspection' : 'Request loss approval'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
