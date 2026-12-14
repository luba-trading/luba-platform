import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatUGX } from '../../../lib/format'
import type { FarmerDisbursementRequest } from '../../../lib/types'

export default function DisbursementActionDialog({ req, action, onClose, onDone, me }: {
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
