import { useEffect, useState } from 'react'
import { Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material'
import { supabase } from '../../lib/supabase'

const SIGNED_URL_SECONDS = 120

interface Props {
  path: string
  title: string
  onClose: () => void
  /** Private storage bucket the file lives in. Defaults to bank deposit proofs. */
  bucket?: 'deposit-proofs' | 'kyc-documents'
}

/** Shows a private file (proof of payment or KYC document) through a short-lived signed link. */
export default function ProofDialog({ path, title, onClose, bucket = 'deposit-proofs' }: Props) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isPdf = path.toLowerCase().endsWith('.pdf')

  useEffect(() => {
    let cancelled = false
    void supabase.storage.from(bucket).createSignedUrl(path, SIGNED_URL_SECONDS).then(({ data, error: e }) => {
      if (cancelled) return
      if (e || !data) setError(e?.message ?? 'Could not open the file.')
      else setUrl(data.signedUrl)
    })
    return () => { cancelled = true }
  }, [bucket, path])

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error">{error}</Alert>}
        {!error && !url && <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress /></Box>}
        {url && !isPdf && (
          <Box component="img" src={url} alt={title} sx={{ width: '100%', borderRadius: 1 }} />
        )}
        {url && isPdf && (
          <Button variant="contained" component="a" href={url} target="_blank" rel="noopener noreferrer">
            Open PDF in a new tab
          </Button>
        )}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}
