import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Alert, Box, Button, Chip, LinearProgress, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import { supabase } from '../lib/supabase'
import { formatUGX, dateTime } from '../lib/format'

interface Summary {
  referral_code: string | null
  total_referrals: number
  activated_referrals: number
  bonus_per_activation_ugx: number
  calculated_earnings_ugx: number
}

interface ReferralRow {
  referral_id: string
  referred_name: string | null
  referred_contact: string | null
  kyc_status: string
  account_status: string
  registered_at: string
  activated: boolean
  has_deposited: boolean
  has_traded: boolean
  trade_count: number
}

const kycColor = (s: string) => (s === 'approved' ? 'success' : s === 'pending' ? 'warning' : s === 'rejected' ? 'error' : 'default') as 'success' | 'warning' | 'error' | 'default'

async function fetchReferralsPage() {
  const [s, r] = await Promise.all([
    supabase.rpc('get_my_referral_summary'),
    supabase.rpc('get_my_referrals'),
  ])
  const err = s.error ?? r.error
  if (err) return { error: err.message, summary: null as Summary | null, rows: [] as ReferralRow[] }
  let summary = ((s.data ?? []) as Summary[])[0] ?? null
  // First visit: no code yet, so create one.
  if (summary && !summary.referral_code) {
    const ensured = await supabase.rpc('ensure_my_referral_code')
    if (ensured.error) return { error: ensured.error.message, summary: null as Summary | null, rows: [] as ReferralRow[] }
    const s2 = await supabase.rpc('get_my_referral_summary')
    summary = ((s2.data ?? []) as Summary[])[0] ?? null
  }
  return { error: null as string | null, summary, rows: (r.data ?? []) as ReferralRow[] }
}

export default function Referrals() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [rows, setRows] = useState<ReferralRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const apply = useCallback((d: Awaited<ReturnType<typeof fetchReferralsPage>>) => {
    setError(d.error)
    if (!d.error) {
      setSummary(d.summary)
      setRows(d.rows)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    void fetchReferralsPage().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [apply])

  const link = useMemo(() => {
    if (!summary?.referral_code) return ''
    return `${window.location.origin}/register?ref=${encodeURIComponent(summary.referral_code)}`
  }, [summary?.referral_code])

  const copy = async () => {
    if (!link) return
    await navigator.clipboard.writeText(link)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <Stack spacing={2}>
      <Box>
        <Typography variant="h3" component="h2">My referrals</Typography>
        <Typography variant="body2" color="text.secondary">
          Share your link to register new investors. You can track their activity here. Earnings are calculated from the current bonus rate (payout is handled by Luba).
        </Typography>
      </Box>

      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {summary && (
        <Paper sx={{ p: 2.5 }}>
          <Typography variant="subtitle2" color="text.secondary">Your referral link</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1, alignItems: { sm: 'center' } }}>
            <Typography sx={{ fontWeight: 700, wordBreak: 'break-all', flex: 1 }}>
              {link || 'Generating your code...'}
            </Typography>
            <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={() => void copy()} disabled={!link}>
              {copied ? 'Copied' : 'Copy link'}
            </Button>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Code: <strong>{summary.referral_code ?? '—'}</strong>
          </Typography>
        </Paper>
      )}

      {summary && (
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          {[
            { label: 'Total referred', value: String(summary.total_referrals) },
            { label: 'Activated (KYC approved)', value: String(summary.activated_referrals) },
            { label: 'Bonus per activation', value: formatUGX(summary.bonus_per_activation_ugx) },
            { label: 'Calculated earnings', value: formatUGX(summary.calculated_earnings_ugx) },
          ].map((c) => (
            <Paper key={c.label} sx={{ p: 2, flex: 1 }}>
              <Typography variant="body2" color="text.secondary">{c.label}</Typography>
              <Typography variant="h5" component="p">{c.value}</Typography>
            </Paper>
          ))}
        </Stack>
      )}

      {!loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No referred investors yet. Share your link to get started.</Typography></Paper>
      )}

      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Investor</TableCell>
                <TableCell>Contact</TableCell>
                <TableCell>KYC</TableCell>
                <TableCell>Deposited</TableCell>
                <TableCell>Traded</TableCell>
                <TableCell align="right">Trades</TableCell>
                <TableCell>Referred</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.referral_id}>
                  <TableCell>{r.referred_name ?? 'Investor'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.referred_contact ?? '—'}</TableCell>
                  <TableCell><Chip size="small" color={kycColor(r.kyc_status)} label={r.kyc_status.replace('_', ' ')} /></TableCell>
                  <TableCell>{r.has_deposited ? 'Yes' : 'No'}</TableCell>
                  <TableCell>{r.has_traded ? 'Yes' : 'No'}</TableCell>
                  <TableCell align="right">{r.trade_count}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{dateTime(r.registered_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      <Alert severity="info">
        For privacy, you can see activity status but not investor portfolios, wallet balances, or documents. Earnings are calculated at the current bonus rate and do not represent an automatic wallet credit.
      </Alert>
    </Stack>
  )
}
