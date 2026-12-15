import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Chip, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../lib/supabase'
import { dateTime } from '../../lib/format'

interface Problem {
  id: string; created_at: string; recipient_name: string; channel: string; template: string
  status: 'failed' | 'pending' | 'sending'; attempts: number; max_attempts: number
  next_attempt_at: string | null; claimed_at: string | null; last_error: string | null
  provider_reference: string | null; total_count: number
}

export default function NotificationProblems() {
  const [rows, setRows] = useState<Problem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const { data, error: e } = await supabase.rpc('list_notification_problems')
      if (e) { setError(e.message); setRows([]) }
      else setRows((data ?? []) as Problem[])
    } catch (e) { setRows([]); setError(e instanceof Error ? e.message : 'Could not load notification problems') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    let active = true
    const fetchRows = async () => {
      try {
        const { data, error: e } = await supabase.rpc('list_notification_problems')
        if (!active) return
        setError(e?.message ?? null); setRows((e ? [] : data ?? []) as Problem[])
      } catch (e) {
        if (active) { setError(e instanceof Error ? e.message : 'Could not load notification problems'); setRows([]) }
      } finally { if (active) setLoading(false) }
    }
    void fetchRows()
    return () => { active = false }
  }, [])
  const total = Number(rows[0]?.total_count ?? 0)
  return <Stack spacing={3}>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
      <Box sx={{ flex: 1 }}><Typography variant="h3" component="h2">Notification problems</Typography>
        <Typography color="text.secondary">Failed messages, retries and claims stuck for more than 10 minutes.</Typography></Box>
      <Button variant="outlined" onClick={() => void load()} disabled={loading}>Refresh</Button>
    </Stack>
    <Alert severity="warning">A stuck claim may already have reached the provider. Check the provider before retrying or contacting a recipient; an automatic retry can send a duplicate. This page does not resend messages.</Alert>
    <Typography variant="body2">For the full dispatch history, open <Button size="small" component={RouterLink} to="/admin/reports">Reports → Notifications</Button>.</Typography>
    {loading && <LinearProgress />}
    {error && <Alert severity="error">Could not load notification problems: {error}</Alert>}
    {!loading && !error && rows.length === 0 && <Paper sx={{ p: 3 }}>No notification problems found. This does not verify that providers or scheduled jobs are running.</Paper>}
    {total > rows.length && <Alert severity="info">Showing {rows.length} of {total} problems. Older records remain in the outbox; use the full notification report.</Alert>}
    {rows.length > 0 && <Paper>{rows.map((r, i) => <Box key={r.id}>
      {i > 0 && <Divider />}
      <Stack spacing={1} sx={{ p: 2 }}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <Typography sx={{ fontWeight: 600, flex: 1 }}>{r.recipient_name} · {r.channel.toUpperCase()}</Typography>
          <Chip size="small" label={r.status === 'sending' ? 'Stale claim' : r.status === 'pending' ? 'Waiting to retry' : 'Failed'} color={r.status === 'failed' ? 'error' : 'warning'} />
        </Stack>
        <Typography variant="body2">{r.template.replace(/_/g, ' ')} · {r.attempts} of {r.max_attempts} attempts · queued {dateTime(r.created_at)}</Typography>
        {r.status === 'pending' && r.next_attempt_at && <Typography variant="body2">Next attempt: {dateTime(r.next_attempt_at)}</Typography>}
        {r.status === 'sending' && <Typography variant="body2">Delivery status is unknown; the provider may already have accepted it.</Typography>}
        {r.provider_reference && <Typography variant="body2">Provider reference: {r.provider_reference}</Typography>}
        {r.last_error && <Typography variant="body2" color="error">{r.last_error}</Typography>}
      </Stack>
    </Box>)}</Paper>}
  </Stack>
}
