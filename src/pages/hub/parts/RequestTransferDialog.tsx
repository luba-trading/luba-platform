import { useEffect, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, TextField, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import type { Hub as HubRow, StockOwnerKind } from '../../../lib/types'
import { type CommodityOption } from '../Hub'

export function RequestTransferDialog({
  hub,
  commodities,
  onClose,
  onDone,
}: {
  hub: HubRow
  commodities: CommodityOption[]
  onClose: () => void
  onDone: () => void
}) {
  const [destinations, setDestinations] = useState<HubRow[]>([])
  const [destinationHubId, setDestinationHubId] = useState('')
  const [commodityCode, setCommodityCode] = useState(commodities[0]?.code ?? '')
  const [ownerKind, setOwnerKind] = useState<StockOwnerKind>('luba')
  const [ownerId, setOwnerId] = useState('')
  const [farmers, setFarmers] = useState<{id:string;full_name:string}[]>([])
  const [quantityKg, setQuantityKg] = useState('')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void supabase.from('hubs').select('id, code, name, district').eq('is_active', true).order('name').then(({ data }) => {
      if (!active) return
      const ds = ((data ?? []) as HubRow[]).filter((h) => h.id !== hub.id)
      setDestinations(ds)
      setDestinationHubId((cur) => cur || ds[0]?.id || '')
    })
    void supabase.from('farmers').select('id,full_name').order('full_name').then(({ data }) => {
      if (!active) return
      setFarmers((data ?? []) as {id:string;full_name:string}[])
    })
    return () => { active = false }
  }, [hub.id])

  const submit = async () => {
    setError(null)
    const kg = Number(quantityKg)
    if (!destinationHubId) { setError('Choose a destination hub.'); return }
    if (!commodityCode) { setError('Choose a commodity.'); return }
    if (!Number.isFinite(kg) || kg <= 0) { setError('Enter a quantity greater than zero.'); return }
    if (ownerKind !== 'luba' && !ownerId.trim()) { setError('Choose the stock owner.'); return }
    setSaving(true)
    const { error: e } = await supabase.rpc('request_hub_transfer', {
      _client_request_id: crypto.randomUUID(),
      _source_hub_id: hub.id,
      _destination_hub_id: destinationHubId,
      _commodity_code: commodityCode,
      _owner_kind: ownerKind,
      _owner_id: ownerKind === 'luba' ? null : ownerId.trim(),
      _quantity_kg: kg,
      _reference: reference.trim() || null,
      _note: note.trim() || null,
    })
    setSaving(false)
    if (e) { setError(e.message); return }
    onDone()
  }

  return (
    <Dialog open onClose={saving ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Request transfer from {hub.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            select
            label="Destination hub"
            value={destinationHubId}
            onChange={(e) => setDestinationHubId(e.target.value)}
            fullWidth
          >
            {destinations.map((h) => (
              <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Commodity"
            value={commodityCode}
            onChange={(e) => setCommodityCode(e.target.value)}
            fullWidth
          >
            {commodities.map((c) => (
              <MenuItem key={c.id} value={c.code}>{c.name}</MenuItem>
            ))}
          </TextField>
          <TextField select label="Stock owner" value={ownerKind} onChange={(e) => { setOwnerKind(e.target.value as StockOwnerKind); setOwnerId('') }} fullWidth>
            <MenuItem value="luba">Luba-owned stock</MenuItem>
            <MenuItem value="farmer">Farmer-owned (consignment)</MenuItem>
            <MenuItem value="investor">Investor-owned</MenuItem>
          </TextField>
          {ownerKind === 'farmer' && (
            <TextField select label="Farmer" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} fullWidth>
              {farmers.map((f) => <MenuItem key={f.id} value={f.id}>{f.full_name}</MenuItem>)}
            </TextField>
          )}
          {ownerKind === 'investor' && (
            <TextField label="Investor profile ID (UUID)" value={ownerId} onChange={(e) => setOwnerId(e.target.value)} fullWidth helperText="Use the investor’s profile/user ID." />
          )}
          <TextField
            label="Quantity (kg)"
            type="number"
            value={quantityKg}
            onChange={(e) => setQuantityKg(e.target.value)}
            slotProps={{ htmlInput: { min: 0, step: '0.001' } }}
            fullWidth
          />
          <TextField
            label="Reference (optional)"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            fullWidth
          />
          <TextField
            label="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            fullWidth
            multiline
            minRows={2}
          />
          <Typography variant="body2" color="text.secondary">
            This requests a transfer of available stock. Ownership does not change. An admin must approve before dispatch.
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={() => void submit()} disabled={saving}>
          {saving ? 'Requesting…' : 'Request transfer'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
