import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { usePrompt } from '../../components/usePrompt'
import { dateTime, formatKg, formatUGX, parseAmount } from '../../lib/format'

interface Holding {
  investor_id: string
  investor_name: string | null
  lot_id: string
  lot_code: string
  commodity: string
  grams_held: number
  first_seen: string
}

interface CostStatus {
  policy: 'strict' | 'provisional'
  opening_cost_recorded: boolean
  uncosted_investors: number
  uncosted_grams: number
  can_sell_uncosted: boolean
}

async function loadAll() {
  const [s, h] = await Promise.all([
    supabase.rpc('get_cost_basis_status'),
    supabase.rpc('get_uncosted_holdings'),
  ])
  const status = ((s.data ?? []) as CostStatus[])[0] ?? null
  return {
    error: s.error?.message ?? h.error?.message ?? null,
    status,
    holdings: (h.data ?? []) as Holding[],
  }
}

/**
 * Produce that investors hold but that has no recorded cost, because it was bought before the
 * platform tracked cost. What it cost is a business decision; this records the answer, one holding
 * at a time, with where the figure came from, so that selling or writing it down is not guesswork.
 *
 * The whole held quantity is costed in one go. A partial entry would drop the holding off this list
 * while the rest of it still had no cost.
 */
export default function OpeningCosts() {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadAll>> | null>(null)
  const [recording, setRecording] = useState<Holding | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const { ask, promptDialog } = usePrompt()

  const apply = useCallback((d: Awaited<ReturnType<typeof loadAll>>) => {
    setData(d)
    setError(d.error)
  }, [])

  useEffect(() => {
    let active = true
    void loadAll().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [apply])

  const setComplete = async (complete: boolean) => {
    const v = await ask(
      complete ? 'Mark opening costs complete?' : 'Mark opening costs not complete?',
      complete ? 'Mark complete' : 'Mark not complete',
      [{ name: 'note', label: complete
        ? 'Why (for example: every holding costed from the March valuation)'
        : 'Why', required: true }])
    if (!v) return
    setDone(null)
    const { error: e } = await supabase.rpc('update_platform_settings', {
      _changes: { opening_cost_recorded: complete }, _note: v.note,
    })
    if (e) return setError(e.message)
    apply(await loadAll())
  }

  if (!data) return <LinearProgress />
  const { status, holdings } = data

  return (
    <section>
      <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Produce with no recorded cost</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Produce bought before the platform tracked cost has no cost on record. Record what it cost so a
        sale shows its real profit and storage loss can be written down against it.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
      {done && <Alert severity="success" sx={{ mb: 1.5 }} onClose={() => setDone(null)}>{done}</Alert>}

      {status && (
        <Paper sx={{ p: 2, mb: 1.5 }}>
          <Stack spacing={1}>
            <Typography>
              {status.uncosted_grams > 0
                ? `${status.uncosted_investors} investor${status.uncosted_investors === 1 ? '' : 's'} hold ${formatKg(status.uncosted_grams)} with no recorded cost.`
                : 'Every holding has a recorded cost.'}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {status.policy === 'provisional'
                ? 'Produce with no cost can currently be sold, collected or written off at zero cost, which makes a sale look like pure profit.'
                : 'Produce with no cost cannot currently be sold, collected or written off.'}
              {' '}Change this under Storage and cost above.
            </Typography>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
              <Chip size="small" color={status.opening_cost_recorded ? 'success' : 'warning'}
                label={status.opening_cost_recorded ? 'Opening costs marked complete' : 'Opening costs not marked complete'} />
              <Button size="small" onClick={() => void setComplete(!status.opening_cost_recorded)}>
                {status.opening_cost_recorded ? 'Mark not complete' : 'Mark complete'}
              </Button>
            </Stack>
            {!status.opening_cost_recorded && (
              <Typography variant="body2" color="text.secondary">
                Until this is marked complete, the daily storage-loss job leaves produce with no recorded
                cost alone, because writing it down could create a loss from nothing.
                {status.uncosted_grams > 0 ? ' Mark it complete once every holding below is costed, or the business has decided to leave the rest.' : ''}
              </Typography>
            )}
          </Stack>
        </Paper>
      )}

      {holdings.length > 0 && (
        <Paper>
          {holdings.map((h, i) => (
            <Box key={`${h.investor_id}:${h.lot_id}`}>
              {i > 0 && <Divider />}
              <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }}>{h.investor_name || 'Unnamed investor'}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {formatKg(h.grams_held)} · {h.lot_code} · {h.commodity} · held since {dateTime(h.first_seen)}
                  </Typography>
                </Box>
                <Button variant="outlined" size="small" onClick={() => { setDone(null); setRecording(h) }}>
                  Record cost
                </Button>
              </Stack>
            </Box>
          ))}
        </Paper>
      )}

      {recording && (
        <RecordDialog holding={recording} onClose={() => setRecording(null)}
          onDone={(message) => {
            setRecording(null)
            setDone(message)
            void loadAll().then(apply)
          }} />
      )}
      {promptDialog}
    </section>
  )
}

const todayInKampala = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Kampala' })

interface DialogProps { holding: Holding; onClose: () => void; onDone: (message: string) => void }

// Mounted only while open so each holding starts with a clean form.
function RecordDialog({ holding, onClose, onDone }: DialogProps) {
  const [today] = useState(todayInKampala)
  const [perKg, setPerKg] = useState('')
  const [acquired, setAcquired] = useState('')
  const [basis, setBasis] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const cost = parseAmount(perKg)
  const total = cost !== null && cost > 0 ? Math.floor((holding.grams_held * cost + 500) / 1000) : null
  const future = acquired !== '' && acquired > today
  const ready = total !== null && acquired !== '' && !future && basis.trim() !== ''

  const save = async () => {
    if (cost === null) return
    setBusy(true)
    setError(null)
    const { error: e } = await supabase.rpc('set_opening_cost', {
      _lot_id: holding.lot_id, _investor_id: holding.investor_id, _grams: holding.grams_held,
      _cost_ugx_per_kg: cost, _acquired_on: acquired, _basis: basis.trim(),
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone(`Cost recorded for ${holding.investor_name || 'the investor'}’s ${holding.lot_code}.`)
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Record cost</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <DialogContentText>
            {holding.investor_name || 'Unnamed investor'} · {holding.lot_code} · {holding.commodity}.
            The whole {formatKg(holding.grams_held)} they hold is costed at once. This is recorded in the
            audit trail and cannot be edited afterwards. It also replaces any zero-cost placeholder left by
            an earlier sale at zero cost.
          </DialogContentText>
          <TextField label="Cost per kilogram (UGX)" value={perKg} onChange={(e) => setPerKg(e.target.value)}
            inputMode="numeric" autoFocus
            error={perKg !== '' && total === null}
            helperText={perKg !== '' && total === null ? 'Enter a whole number above zero.'
              : total !== null ? `Total cost ${formatUGX(total)}.` : ' '} />
          <TextField label="Acquired on" type="date" value={acquired}
            onChange={(e) => setAcquired(e.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: today } }}
            error={future} helperText={future ? 'It cannot be in the future.' : 'When the investor acquired it.'} />
          <TextField label="Where the figure came from" value={basis} onChange={(e) => setBasis(e.target.value)}
            multiline minRows={2}
            helperText="A valuation, a purchase record, or an agreement with the investor." />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy || !ready}>
          {busy ? 'Saving…' : 'Record cost'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
