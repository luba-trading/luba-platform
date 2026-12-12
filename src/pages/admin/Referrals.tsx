import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, LinearProgress, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { downloadCsv } from '../../lib/csv'
import { dateTime, formatUGX } from '../../lib/format'

interface ReferralRow {
  referral_id: string
  attributed_at: string
  code: string
  agent_name: string | null
  agent_email: string | null
  referred_name: string | null
  referred_email: string | null
  referred_phone: string | null
  kyc_status: string
  account_status: string
  activated: boolean
  has_deposited: boolean
  has_traded: boolean
  trade_count: number
}

const kycColor = (s: string) => (s === 'approved' ? 'success' : s === 'pending' ? 'warning' : s === 'rejected' ? 'error' : 'default') as 'success' | 'warning' | 'error' | 'default'

async function fetchReferralsPage() {
  const [r, s] = await Promise.all([
    supabase.rpc('admin_list_referrals'),
    supabase.from('platform_settings').select('referral_bonus_ugx').limit(1).maybeSingle(),
  ])
  return {
    error: (r.error ?? s.error)?.message ?? null,
    rows: (r.data ?? []) as ReferralRow[],
    bonus: Number((s.data as { referral_bonus_ugx?: number } | null)?.referral_bonus_ugx ?? 0),
  }
}

export default function AdminReferrals() {
  const [rows, setRows] = useState<ReferralRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [bonus, setBonus] = useState<number>(0)
  const [bonusInput, setBonusInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)

  const apply = useCallback((d: Awaited<ReturnType<typeof fetchReferralsPage>>) => {
    setError(d.error)
    setRows(d.rows)
    setBonus(d.bonus)
    setBonusInput(String(d.bonus))
    setLoading(false)
  }, [])

  const load = async () => {
    setLoading(true)
    setError(null)
    apply(await fetchReferralsPage())
  }

  useEffect(() => {
    let active = true
    void fetchReferralsPage().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [apply])

  const totals = useMemo(() => {
    const activated = rows.filter((r) => r.activated).length
    return { total: rows.length, activated, earnings: activated * bonus }
  }, [rows, bonus])

  const saveBonus = async () => {
    setSaving(true); setSaved(null); setError(null)
    const n = Math.max(0, Math.floor(Number(bonusInput)))
    const { error } = await supabase.rpc('admin_set_referral_bonus', { _bonus_ugx: n })
    setSaving(false)
    if (error) { setError(error.message); return }
    setBonus(n); setSaved('Bonus rate saved.')
    void load()
  }

  const exportCsv = () => downloadCsv(`luba-referrals-${new Date().toISOString().slice(0,10)}.csv`, [
    ['Date', 'Code', 'Agent', 'Agent email', 'Referred investor', 'Referred email', 'Referred phone', 'KYC', 'Account', 'Activated', 'Deposited', 'Traded', 'Trades'],
    ...rows.map((r) => [r.attributed_at, r.code, r.agent_name, r.agent_email, r.referred_name, r.referred_email, r.referred_phone, r.kyc_status, r.account_status, r.activated ? 'Yes' : 'No', r.has_deposited ? 'Yes' : 'No', r.has_traded ? 'Yes' : 'No', r.trade_count]),
  ])

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h3" component="h2">Referrals</Typography>
        <Typography variant="body2" color="text.secondary">
          Marketing agent referral attributions and activity. Earnings are calculated (bonus × activated referrals) and are not automatic wallet credits.
        </Typography>
      </Box>

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {saved && <Alert severity="success">{saved}</Alert>}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
        {[
          { label: 'Total referrals', value: String(totals.total) },
          { label: 'Activated (KYC approved)', value: String(totals.activated) },
          { label: 'Bonus per activation', value: formatUGX(bonus) },
          { label: 'Calculated earnings (total)', value: formatUGX(totals.earnings) },
        ].map((c) => (
          <Paper key={c.label} sx={{ p: 2, flex: 1 }}>
            <Typography variant="body2" color="text.secondary">{c.label}</Typography>
            <Typography variant="h5" component="p">{c.value}</Typography>
          </Paper>
        ))}
      </Stack>

      <Paper sx={{ p: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
          <TextField label="Bonus per activated referral (UGX)" size="small" type="number" value={bonusInput}
            onChange={(e) => setBonusInput(e.target.value)} sx={{ maxWidth: 280 }} />
          <Button variant="contained" onClick={() => void saveBonus()} disabled={saving}>{saving ? 'Saving…' : 'Save bonus rate'}</Button>
          <Box sx={{ flex: 1 }} />
          <Button variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
        </Stack>
      </Paper>

      {!loading && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No referrals recorded yet.</Typography></Paper>
      )}

      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Code</TableCell>
                <TableCell>Agent</TableCell>
                <TableCell>Referred investor</TableCell>
                <TableCell>Contact</TableCell>
                <TableCell>KYC</TableCell>
                <TableCell>Deposited</TableCell>
                <TableCell>Traded</TableCell>
                <TableCell align="right">Trades</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.referral_id}>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(r.attributed_at)}</TableCell>
                  <TableCell><strong>{r.code}</strong></TableCell>
                  <TableCell>{r.agent_name ?? r.agent_email ?? '—'}</TableCell>
                  <TableCell>{r.referred_name ?? '—'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.referred_phone ?? r.referred_email ?? '—'}</TableCell>
                  <TableCell><Chip size="small" color={kycColor(r.kyc_status)} label={r.kyc_status.replace('_', ' ')} /></TableCell>
                  <TableCell>{r.has_deposited ? 'Yes' : 'No'}</TableCell>
                  <TableCell>{r.has_traded ? 'Yes' : 'No'}</TableCell>
                  <TableCell align="right">{r.trade_count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
