import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatUGX } from '../../../lib/format'
import type { OutrightCreditRequest } from './types'

export default function CreditRequestActionDialog({ req, action, onClose, onDone }: {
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
