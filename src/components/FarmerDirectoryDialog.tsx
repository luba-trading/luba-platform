import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, LinearProgress,
  Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { formatMsisdn } from '../lib/format'

interface FarmerRow {
  id: string
  full_name: string
  phone: string | null
  village: string | null
  district: string | null
  hub_id: string | null
  hubs: { name: string } | null
}

// Plenty for the pilot. A hub has a few hundred farmers at most; if the platform outgrows
// this, the list says so rather than quietly dropping people.
const LIMIT = 1000

async function loadFarmers(hubId?: string) {
  let q = supabase.from('farmers')
    .select('id, full_name, phone, village, district, hub_id, hubs(name)')
    .order('full_name').limit(LIMIT)
  if (hubId) q = q.eq('hub_id', hubId)
  const { data, error } = await q
  return { error: error?.message ?? null, rows: (data ?? []) as unknown as FarmerRow[] }
}

interface Props {
  /** A hub manager sees their own hub's farmers; an admin leaves this out to see everyone. */
  hubId?: string
  /** Only a platform admin may change a phone number: payouts are sent to it. */
  canEditPhone: boolean
  onClose: () => void
  /** A farmer was changed, so names elsewhere on the page are stale. */
  onChanged?: () => void
}

export default function FarmerDirectoryDialog({ hubId, canEditPhone, onClose, onChanged }: Props) {
  const [rows, setRows] = useState<FarmerRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<FarmerRow | null>(null)
  const [savedName, setSavedName] = useState<string | null>(null)

  const apply = useCallback((d: Awaited<ReturnType<typeof loadFarmers>>) => {
    setError(d.error)
    setRows(d.rows)
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    void loadFarmers(hubId).then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [hubId, apply])

  if (editing) {
    return (
      <EditForm farmer={editing} canEditPhone={canEditPhone} onClose={onClose}
        onBack={() => setEditing(null)}
        onSaved={(name) => {
          setEditing(null)
          setSavedName(name)
          onChanged?.()
          void loadFarmers(hubId).then(apply)
        }} />
    )
  }

  const q = search.trim().toLowerCase()
  const digits = q.replace(/[^0-9]/g, '')
  const shown = q === '' ? rows : rows.filter((f) =>
    f.full_name.toLowerCase().includes(q)
    || (f.village ?? '').toLowerCase().includes(q)
    // 0772… and 256772… both find 256772…
    || (digits.length >= 3 && (f.phone ?? '').includes(digits.startsWith('0') ? `256${digits.slice(1)}` : digits)))

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Farmers</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {loading && <LinearProgress />}
          {error && <Alert severity="error">{error}</Alert>}
          {savedName && <Alert severity="success" onClose={() => setSavedName(null)}>{savedName} was updated.</Alert>}
          <TextField label="Search by name, village or number" value={search}
            onChange={(e) => setSearch(e.target.value)} />
          {rows.length >= LIMIT && (
            <Alert severity="info">Showing the first {LIMIT.toLocaleString('en-US')} farmers by name.</Alert>
          )}
          {!loading && !error && shown.length === 0 && (
            <Typography color="text.secondary">
              {rows.length === 0 ? 'No farmers are registered yet.' : 'No farmer matches that search.'}
            </Typography>
          )}
          <Box>
            {shown.map((f, i) => (
              <Box key={f.id}>
                {i > 0 && <Divider />}
                <Stack direction="row" spacing={2} sx={{ py: 1.5, alignItems: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{f.full_name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[f.phone ? formatMsisdn(f.phone) : 'No number', f.village, f.district,
                        hubId ? null : f.hubs?.name].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                  <Button size="small" onClick={() => { setSavedName(null); setEditing(f) }}>
                    Edit
                  </Button>
                </Stack>
              </Box>
            ))}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}

interface FormProps {
  farmer: FarmerRow
  canEditPhone: boolean
  onClose: () => void
  onBack: () => void
  onSaved: (name: string) => void
}

function EditForm({ farmer, canEditPhone, onClose, onBack, onSaved }: FormProps) {
  const startPhone = farmer.phone ? formatMsisdn(farmer.phone) : ''
  const [name, setName] = useState(farmer.full_name)
  const [phone, setPhone] = useState(startPhone)
  const [village, setVillage] = useState(farmer.village ?? '')
  const [district, setDistrict] = useState(farmer.district ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const changed = name.trim() !== farmer.full_name
    || (canEditPhone && phone.trim() !== startPhone)
    || village.trim() !== (farmer.village ?? '')
    || district.trim() !== (farmer.district ?? '')

  const save = async () => {
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('update_farmer', {
      _farmer_id: farmer.id,
      _full_name: name,
      // update_farmer() treats a missing number as "remove it", so a hub manager, who may not
      // change it, sends the stored number back untouched.
      _phone: canEditPhone ? (phone.trim() || null) : farmer.phone,
      _village: village.trim() || null,
      _district: district.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onSaved(name.trim())
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Edit {farmer.full_name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField label="Full name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          {canEditPhone ? (
            <TextField label="Mobile number" value={phone} onChange={(e) => setPhone(e.target.value)}
              inputMode="tel"
              helperText="Payouts are sent to this number. Change it only once the farmer has confirmed the new one. A number can belong to only one farmer." />
          ) : (
            <TextField label="Mobile number" value={startPhone || 'No number'} disabled
              helperText="Only a platform admin can change a farmer’s number, because payouts are sent to it." />
          )}
          <TextField label="Village" value={village} onChange={(e) => setVillage(e.target.value)} />
          <TextField label="District" value={district} onChange={(e) => setDistrict(e.target.value)} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onBack} disabled={busy}>Back</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !changed || name.trim() === ''}>
          {busy ? 'Saving…' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
