import { useEffect, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField } from '@mui/material'
import { supabase } from '../../lib/supabase'

interface Option { id: string; name: string }

/** A sale of Luba's own stock made outside a bulk offer. */
export default function ManualSaleDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [hubs, setHubs] = useState<Option[]>([])
  const [commodities, setCommodities] = useState<Option[]>([])
  const [f, setF] = useState({ hub: '', commodity: '', buyer: '', contact: '', kg: '', price: '', reference: '', notes: '' })
  const [requestId] = useState(() => crypto.randomUUID())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void Promise.all([
      supabase.from('hubs').select('id,name').eq('is_active', true).order('name'),
      supabase.from('commodities').select('id,name').order('name'),
    ]).then(([h, c]) => {
      setHubs((h.data ?? []) as Option[])
      setCommodities((c.data ?? []) as Option[])
    })
  }, [])

  const field = (key: keyof typeof f, label: string, options?: Option[]) => (
    <TextField label={label} value={f[key]} select={!!options} type={key === 'kg' || key === 'price' ? 'number' : 'text'}
      onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))}>
      {options?.map((o) => <MenuItem key={o.id} value={o.id}>{o.name}</MenuItem>)}
    </TextField>
  )
  const ready = f.hub && f.commodity && f.buyer.trim() && Number(f.kg) > 0 && Number(f.price) > 0

  const save = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('submit_manual_commercial_sale', {
      _client_request_id: requestId,
      _hub_id: f.hub, _commodity_id: f.commodity, _buyer_name: f.buyer.trim(), _buyer_contact: f.contact || null,
      _quantity_kg: Number(f.kg), _price_per_kg_ugx: Math.round(Number(f.price)),
      _payment_reference: f.reference || null, _notes: f.notes || null,
    })
    setBusy(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Record a sale</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="warning">This removes Luba's stock from the hub and cannot be undone.</Alert>
          {error && <Alert severity="error">{error}</Alert>}
          {field('hub', 'Dispatch hub', hubs)}
          {field('commodity', 'Commodity', commodities)}
          {field('buyer', 'Buyer name')}
          {field('contact', 'Buyer contact (optional)')}
          {field('kg', 'Quantity (kg)')}
          {field('price', 'Price per kg (UGX)')}
          {field('reference', 'Payment reference (optional)')}
          {field('notes', 'Notes (optional)')}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !ready}>Record sale</Button>
      </DialogActions>
    </Dialog>
  )
}
