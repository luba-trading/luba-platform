import { useEffect, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Table, TableBody, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime, formatKg, formatUGX } from '../../../lib/format'
import type { BuybackReportRow } from '../../../lib/types'
import { Cells } from './Cells'
import { useRange } from './useRange'

export function BuybackReport() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<BuybackReportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_buybacks', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as BuybackReportRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const settled = rows.filter((r) => r.status === 'settled')
  const paid = settled.reduce((n, r) => n + (r.net_ugx ?? 0), 0)
  const fees = settled.reduce((n, r) => n + (r.fee_ugx ?? 0), 0)

  const exportCsv = () => downloadCsv(`luba-buybacks-${from}-to-${to}.csv`, [
    ['Last step', 'Status', 'Investor', 'Commodity', 'Hub', 'Quantity (kg)', 'UGX/kg (asked if not yet priced)', 'Gross', 'Fee', 'Net', 'Funded', 'Deadline'],
    ...rows.map((r) => [r.activity_at, r.status, r.investor, r.commodity, r.hub, r.grams / 1000, r.price_per_kg, r.gross_ugx, r.fee_ugx, r.net_ugx, r.funded === null ? '' : r.funded ? 'yes' : 'no', r.due_at]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No buy-back activity in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <>
          <Typography>{settled.length} settled · {formatUGX(paid)} paid to investors · {formatUGX(fees)} fee revenue</Typography>
          <TableContainer component={Paper}>
            <Table size="small">
              <TableHead><TableRow><Cells>Last step</Cells><Cells>Status</Cells><Cells>Investor</Cells><Cells>Produce</Cells><Cells right>Quantity</Cells><Cells right>Price / kg</Cells><Cells right>Net</Cells><Cells right>Fee</Cells><Cells>Deadline</Cells></TableRow></TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.match_id ?? r.request_id}>
                    <Cells>{dateTime(r.activity_at)}</Cells><Cells>{r.status}</Cells><Cells>{r.investor}</Cells><Cells>{r.commodity}, {r.hub}</Cells><Cells right>{formatKg(r.grams)}</Cells><Cells right>{formatUGX(r.price_per_kg)}</Cells><Cells right>{r.net_ugx === null ? '—' : formatUGX(r.net_ugx)}</Cells><Cells right>{r.fee_ugx === null ? '—' : formatUGX(r.fee_ugx)}</Cells><Cells>{r.due_at ? dateTime(r.due_at) : '—'}</Cells>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}
    </Stack>
  )
}
