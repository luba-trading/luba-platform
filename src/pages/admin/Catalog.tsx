import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'

type Kind = 'hubs' | 'commodities'
type Item = { id: string; code: string; name: string; district?: string | null; is_active: boolean }

type Props = { kind: Kind }

/** Master records are never deleted: existing lots, prices and movements can refer to them. */
export default function Catalog({ kind }: Props) {
  const isHub = kind === 'hubs'
  const singular = isHub ? 'hub' : 'commodity'
  const [items, setItems] = useState<Item[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [district, setDistrict] = useState('')
  const [changingHub, setChangingHub] = useState<Item | null>(null)

  const load = useCallback(async () => {
    const result = await supabase.from(kind).select(isHub ? 'id, code, name, district, is_active' : 'id, code, name, is_active').order('name')
    if (result.error) setError(result.error.message)
    else setItems((result.data ?? []) as unknown as Item[])
    setLoading(false)
  }, [kind, isHub])

  useEffect(() => {
    let active = true
    void supabase.from(kind).select(isHub ? 'id, code, name, district, is_active' : 'id, code, name, is_active').order('name').then((result) => {
      if (!active) return
      if (result.error) setError(result.error.message)
      else setItems((result.data ?? []) as unknown as Item[])
      setLoading(false)
    })
    return () => { active = false }
  }, [kind, isHub])

  const open = (item: Item | 'new') => {
    setError(null); setMessage(null); setEditing(item)
    setName(item === 'new' ? '' : item.name)
    setCode(item === 'new' ? '' : item.code)
    setDistrict(item === 'new' ? '' : item.district ?? '')
  }
  const cleanCode = code.trim().toUpperCase()
  const validCode = (isHub ? /^[A-Z0-9_-]{2,20}$/ : /^[A-Z0-9_]{2,20}$/).test(cleanCode)
  const save = async () => {
    if (!editing || !name.trim() || (editing === 'new' && !validCode) || busy) return
    setBusy(true); setError(null); setMessage(null)
    try {
      const values = isHub ? { name: name.trim(), district: district.trim() || null } : { name: name.trim() }
      const result = editing === 'new'
        ? await supabase.from(kind).insert({ ...values, code: cleanCode, is_active: isHub })
        : await supabase.from(kind).update(values).eq('id', editing.id)
      if (result.error) { setError(result.error.message); return }
      setEditing(null)
      setMessage(editing === 'new' ? `${isHub ? 'Hub' : 'Commodity'} added.${isHub ? '' : ' Trading is closed until you open it under Prices.'}` : `${isHub ? 'Hub' : 'Commodity'} updated.`)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Please try again.') }
    finally { setBusy(false) }
  }
  const changeHub = async () => {
    if (!changingHub || busy) return
    setBusy(true); setError(null); setMessage(null)
    try {
      const { error: e } = await supabase.from('hubs').update({ is_active: !changingHub.is_active }).eq('id', changingHub.id)
      if (e) { setError(e.message); return }
      setMessage(`Hub ${changingHub.is_active ? 'deactivated' : 'reactivated'}.`)
      setChangingHub(null)
      await load()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not update the hub. Please try again.') }
    finally { setBusy(false) }
  }

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && editing === null && changingHub === null && <Alert severity="error">{error}</Alert>}
      {message && <Alert severity="success">{message}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h3" component="h2">{isHub ? 'Hubs' : 'Commodities'}</Typography>
          <Typography color="text.secondary">{isHub
            ? 'Manage the locations where produce is held. Records are kept for their history.'
            : 'Manage the commodities used across the platform. New commodities start closed for trading.'}</Typography>
        </Box>
        <Button variant="contained" onClick={() => open('new')}>Add {singular}</Button>
      </Stack>
      {isHub ? <Alert severity="info">Assign hub managers under People → Roles. Deactivating a hub can affect operations and does not transfer or remove its stock.</Alert>
        : <Alert severity="info">Set prices and open or close trading under <Button component={RouterLink} to="/admin/prices" size="small">Prices</Button>. Website visibility and photos are managed under <Button component={RouterLink} to="/admin/website" size="small">Website</Button>.</Alert>}
      <Paper>
        {!loading && items.length === 0 && <Typography sx={{ p: 2 }}>No {kind} have been set up yet.</Typography>}
        {items.map((item, i) => <Box key={item.id}>
          {i > 0 && <Divider />}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 2, alignItems: { sm: 'center' } }}>
            <Box sx={{ flex: 1 }}><Typography sx={{ fontWeight: 600 }}>{item.name} · {item.code}</Typography>
              {isHub && <Typography variant="body2" color="text.secondary">{item.district || 'District not specified'}</Typography>}</Box>
            <Chip size="small" label={isHub ? (item.is_active ? 'Active' : 'Inactive') : (item.is_active ? 'Trading open' : 'Trading closed')} color={item.is_active ? 'success' : 'default'} />
            <Button onClick={() => open(item)} aria-label={`Edit ${item.name}`}>Edit</Button>
            {isHub && <Button color={item.is_active ? 'warning' : 'primary'} onClick={() => { setError(null); setChangingHub(item) }} aria-label={`${item.is_active ? 'Deactivate' : 'Reactivate'} ${item.name}`}>{item.is_active ? 'Deactivate' : 'Reactivate'}</Button>}
          </Stack>
        </Box>)}
      </Paper>
      <Dialog open={editing !== null} onClose={() => { if (!busy) setEditing(null) }} fullWidth maxWidth="sm">
        <DialogTitle>{editing === 'new' ? 'Add' : 'Edit'} {singular}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {error && <Alert severity="error">{error}</Alert>}
            <TextField label="Name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
            <TextField label="Short code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} required disabled={editing !== 'new'}
              helperText={editing === 'new' ? `2–20 letters, numbers or underscores${isHub ? ' (hyphens also allowed)' : ''}. The code cannot be edited here later.` : 'Codes are kept unchanged to protect historical references.'} />
            {isHub && <TextField label="District (optional)" value={district} onChange={(e) => setDistrict(e.target.value)} />}
            {editing === 'new' && !isHub && <Typography variant="body2">Trading starts closed. Set a price and open trading on the Prices page when ready.</Typography>}
          </Stack>
        </DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setEditing(null)}>Cancel</Button>
          <Button variant="contained" onClick={() => void save()} disabled={busy || !name.trim() || (editing === 'new' && !validCode)}>Save {singular}</Button></DialogActions>
      </Dialog>
      <Dialog open={changingHub !== null} onClose={() => { if (!busy) setChangingHub(null) }}>
        <DialogTitle>{changingHub?.is_active ? 'Deactivate' : 'Reactivate'} hub?</DialogTitle>
        <DialogContent>{error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}<DialogContentText>{changingHub?.is_active
          ? `Deactivating ${changingHub.name} hides it from active-hub selection and can interrupt receiving, trading and transfers. It does not move stock or resolve outstanding work. Check inventory and open operations first.`
          : `Reactivate ${changingHub?.name} so it can be selected for operations again?`}</DialogContentText></DialogContent>
        <DialogActions><Button disabled={busy} onClick={() => setChangingHub(null)}>Cancel</Button>
          <Button disabled={busy} color={changingHub?.is_active ? 'warning' : 'primary'} variant="contained" onClick={() => void changeHub()}>{changingHub?.is_active ? 'Deactivate hub' : 'Reactivate hub'}</Button></DialogActions>
      </Dialog>
    </Stack>
  )
}
