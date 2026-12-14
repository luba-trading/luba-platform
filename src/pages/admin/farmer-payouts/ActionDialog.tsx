import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack, TextField } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatUGX } from '../../../lib/format'
import type { FarmerPayout } from '../../../lib/types'

export type Action = 'approve' | 'paid' | 'cancel'

const copy: Record<Action, { title: string; button: string; field: string; required: boolean }> = {
  approve: { title: 'Approve this payout?', button: 'Approve', field: 'Note (optional)', required: false },
  paid: { title: 'Record the transfer', button: 'Mark as sent', field: 'Mobile Money or bank reference', required: true },
  cancel: { title: 'Cancel this payout?', button: 'Cancel payout', field: 'Why is it being cancelled', required: true },
}

export default function ActionDialog({ payout: p, action, onClose, onDone, onStale, me }: {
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
