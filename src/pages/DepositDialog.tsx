import { useRef, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { formatUGX } from '../lib/format'
import { depositAccount, depositAccountConfigured } from '../lib/depositInstructions'

// Must match the deposit-proofs bucket limits (migration 20261210140000_kyc).
const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']

// Mount only while open (see Wallet) so every deposit starts with a clean form.
interface Props { open: boolean; onClose: () => void; onDone: () => void }

export default function DepositDialog({ open, onClose, onDone }: Props) {
  const { session } = useAuth()
  const fileInput = useRef<HTMLInputElement>(null)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  const amountUgx = Number(amount.replace(/[,\s]/g, ''))
  const amountValid = Number.isSafeInteger(amountUgx) && amountUgx > 0

  const pickFile = (f: File | undefined) => {
    setError(null)
    if (!f) return setFile(null)
    if (!ALLOWED.includes(f.type)) return setError('Upload a JPG, PNG, WebP or PDF file.')
    if (f.size > MAX_BYTES) return setError('The file is larger than 10 MB.')
    setFile(f)
  }

  const submit = async () => {
    const userId = session?.user.id
    if (!userId || !file) return
    setBusy(true)
    setError(null)

    // Unique name, never upsert: uploaded evidence is immutable.
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)
    const path = `${userId}/${crypto.randomUUID()}-${safeName}`
    const up = await supabase.storage.from('deposit-proofs').upload(path, file, {
      contentType: file.type, upsert: false,
    })
    if (up.error) {
      setBusy(false)
      return setError(`Could not upload the proof of payment: ${up.error.message}`)
    }

    const { error: rpcError } = await supabase.rpc('submit_bank_deposit', {
      _amount_ugx: amountUgx, _bank_reference: reference.trim(), _proof_path: path,
    })
    setBusy(false)
    if (rpcError) return setError(rpcError.message)
    setDone(true)
    onDone()
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Add money by bank transfer</DialogTitle>
      <DialogContent>
        {done ? (
          <Alert severity="success" sx={{ mt: 1 }}>
            Thank you. We received your proof of payment for {formatUGX(amountUgx)}. Your wallet is
            credited once our team confirms the transfer.
          </Alert>
        ) : (
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            {depositAccountConfigured ? (
              <Box sx={{ p: 2, borderRadius: 1, bgcolor: 'action.hover' }}>
                <Typography variant="body2" color="text.secondary">1. Transfer to this account</Typography>
                <Typography sx={{ fontWeight: 600 }}>{depositAccount.accountName}</Typography>
                <Typography>{depositAccount.bankName} · {depositAccount.accountNumber}</Typography>
              </Box>
            ) : (
              <Alert severity="warning">
                The bank account for deposits has not been set up yet. Do not transfer money until it is shown here.
              </Alert>
            )}

            <Typography variant="body2" color="text.secondary">
              2. Enter the amount and the bank’s transaction reference, and upload your receipt.
            </Typography>
            <TextField label="Amount (UGX)" value={amount} onChange={(e) => setAmount(e.target.value)}
              inputMode="numeric" error={amount !== '' && !amountValid}
              helperText={amount !== '' && !amountValid ? 'Enter a whole number of shillings.' : ' '} />
            <TextField label="Bank reference" value={reference} onChange={(e) => setReference(e.target.value)}
              helperText="The transaction ID on your receipt. Each reference can be used once." />

            <Box>
              <input ref={fileInput} type="file" hidden accept={ALLOWED.join(',')}
                onChange={(e) => pickFile(e.target.files?.[0])} />
              <Button variant="outlined" onClick={() => fileInput.current?.click()}>
                {file ? 'Change file' : 'Upload proof of payment'}
              </Button>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {file ? file.name : 'JPG, PNG, WebP or PDF, up to 10 MB.'}
              </Typography>
            </Box>

            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{done ? 'Close' : 'Cancel'}</Button>
        {!done && (
          <Button variant="contained" onClick={() => void submit()}
            disabled={busy || !amountValid || !reference.trim() || !file}>
            {busy ? 'Submitting…' : 'Submit'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
