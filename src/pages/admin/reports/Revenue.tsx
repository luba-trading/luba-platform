import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { formatKg, formatUGX } from '../../../lib/format'
import type { RevenueRow, TradeVolumeRow } from '../../../lib/types'
import { causeLabel } from './format'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

export function Revenue() {
  const { from, to, valid, picker } = useRange()
  const [revenue, setRevenue] = useState<RevenueRow[]>([])
  const [volume, setVolume] = useState<TradeVolumeRow[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void Promise.all([
      supabase.rpc('report_revenue', { _from: from, _to: to }),
      supabase.rpc('report_trade_volume', { _from: from, _to: to }),
      supabase.from('commodities').select('id, name'),
    ]).then(([r, v, c]) => {
      if (!active) return
      setError((r.error ?? v.error ?? c.error)?.message ?? null)
      setRevenue((r.data ?? []) as RevenueRow[])
      setVolume((v.data ?? []) as TradeVolumeRow[])
      setNames(new Map((c.data ?? []).map((x) => [x.id as string, x.name as string])))
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const total = revenue.reduce((s, r) => s + Number(r.revenue_ugx), 0)
  const byCause = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of revenue) m.set(r.entry_type, (m.get(r.entry_type) ?? 0) + Number(r.revenue_ugx))
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [revenue])

  const exportCsv = () => downloadCsv(`luba-revenue-${from}-to-${to}.csv`, [
    ['Day', 'Posted to', 'Caused by', 'Revenue (UGX)', 'Entries'],
    ...revenue.map((r) => [r.day, r.source, r.entry_type, r.revenue_ugx, r.entries]),
    [],
    ['Commodity', 'Side', 'Trades', 'Kilograms', 'Value before fee (UGX)', 'Fees (UGX)'],
    ...volume.map((v) => [names.get(v.commodity_id), v.side, v.trades, v.grams / 1000, v.gross_ugx, v.fee_ugx]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={revenue.length === 0 && volume.length === 0}>Download CSV</Button>
      </Box>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      {valid && !loading && !error && (
        <>
          <Paper sx={{ p: 2 }}>
            <Typography variant="body2" color="text.secondary">Income in this period</Typography>
            <Typography variant="h2" component="p">{formatUGX(total)}</Typography>
            {byCause.length > 0 && (
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', mt: 1 }}>
                {byCause.map(([cause, ugx]) => (
                  <Chip key={cause} size="small" variant="outlined" label={`${causeLabel(cause)}: ${formatUGX(ugx)}`} />
                ))}
              </Stack>
            )}
          </Paper>

          <Typography variant="subtitle1">Trades in this period</Typography>
          {volume.length === 0 ? (
            <Paper sx={{ p: 3 }}><Typography color="text.secondary">No trades were executed in this period.</Typography></Paper>
          ) : (
            <TableContainer component={Paper}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <Cells>Commodity</Cells><Cells>Side</Cells><Cells right>Trades</Cells>
                    <Cells right>Quantity</Cells><Cells right>Value before fee</Cells><Cells right>Fees</Cells>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {volume.map((v) => (
                    <TableRow key={`${v.commodity_id}-${v.side}`}>
                      <Cells>{names.get(v.commodity_id)}</Cells><Cells>{v.side === 'buy' ? 'Investors bought' : 'Investors sold'}</Cells>
                      <Cells right>{v.trades}</Cells><Cells right>{formatKg(v.grams)}</Cells>
                      <Cells right>{formatUGX(v.gross_ugx)}</Cells><Cells right>{formatUGX(v.fee_ugx)}</Cells>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          <Typography variant="subtitle1">Income by day</Typography>
          {revenue.length === 0 ? (
            <Paper sx={{ p: 3 }}><Typography color="text.secondary">No income was posted in this period.</Typography></Paper>
          ) : (
            <TableContainer component={Paper}>
              <Table size="small">
                <TableHead>
                  <TableRow><Cells>Day</Cells><Cells>Caused by</Cells><Cells>Posted to</Cells><Cells right>Entries</Cells><Cells right>Income</Cells></TableRow>
                </TableHead>
                <TableBody>
                  {revenue.map((r) => (
                    <TableRow key={`${r.day}-${r.source}-${r.entry_type}`}>
                      <Cells>{r.day}</Cells><Cells>{causeLabel(r.entry_type)}</Cells><Cells>{causeLabel(r.source)}</Cells>
                      <Cells right>{r.entries}</Cells><Cells right>{formatUGX(r.revenue_ugx)}</Cells>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </>
      )}
    </Stack>
  )
}
