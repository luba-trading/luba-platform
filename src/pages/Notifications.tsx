import { useCallback, useEffect, useState } from 'react'
import { Alert, Box, Divider, FormControlLabel, LinearProgress, Paper, Stack, Switch, Typography } from '@mui/material'
import { supabase } from '../lib/supabase'

type Channel = 'sms' | 'email'
interface OptOut { category: string; channel: Channel }

async function loadOptOuts() {
  const { data, error } = await supabase.from('notification_opt_outs').select('category, channel')
  return { error: error?.message ?? null, rows: (data ?? []) as OptOut[] }
}

/**
 * Which price alerts a person receives. Only the price alerts can be turned off: everything else
 * Luba sends is about their own money, trades, offers or account, and stays on.
 *
 * Turning one off is saved straight away, because a switch that needs a Save button beside it is a
 * switch people leave half-done. The database removes any alert already waiting to be sent.
 */
export default function Notifications() {
  const [off, setOff] = useState<Set<Channel>>(new Set())
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState<Channel | null>(null)
  const [error, setError] = useState<string | null>(null)

  const apply = useCallback((d: Awaited<ReturnType<typeof loadOptOuts>>) => {
    setError(d.error)
    setOff(new Set(d.rows.filter((r) => r.category === 'price_alerts').map((r) => r.channel)))
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    void loadOptOuts().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [apply])

  const toggle = async (channel: Channel, on: boolean) => {
    setSaving(channel)
    setError(null)
    const { error: e } = await supabase.rpc('set_notification_opt_out', {
      _category: 'price_alerts', _channel: channel, _opted_out: !on,
    })
    // Read it back either way: the switch shows what is saved, not what was clicked.
    const d = await loadOptOuts()
    setSaving(null)
    apply(d)
    if (e) setError(e.message)
  }

  const row = (channel: Channel, label: string, help: string) => (
    <FormControlLabel
      sx={{ alignItems: 'flex-start', m: 0, py: 1.5, px: 2, width: '100%' }}
      control={<Switch sx={{ mt: -0.25 }} checked={!off.has(channel)} disabled={loading || saving !== null}
        onChange={(e) => void toggle(channel, e.target.checked)} />}
      label={<Box sx={{ pl: 1 }}><Typography>{label}</Typography>
        <Typography variant="body2" color="text.secondary">{help}</Typography></Box>} />
  )

  return (
    <Stack spacing={2}>
      <Typography variant="h2" component="h1">Notifications</Typography>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Price changes</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          We tell you each time Luba publishes a new price. Switch off the ones you don’t want. Changes save as you make them.
        </Typography>
        <Paper>
          {row('sms', 'Text message', 'A text to your phone number on every new price.')}
          <Divider />
          {row('email', 'Email', 'An email to your address on every new price.')}
        </Paper>
      </section>
      <Typography variant="body2" color="text.secondary">
        We always send messages about your money, trades, offers and account, such as a deposit credited, a
        withdrawal paid or a change to your identity check. Those can’t be switched off.
      </Typography>
    </Stack>
  )
}
