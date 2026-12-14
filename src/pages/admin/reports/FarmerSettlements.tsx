import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime, formatKg, formatUGX } from '../../../lib/format'
import type { FarmerSettlementReportRow } from '../../../lib/types'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

export function FarmerSettlements() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<FarmerSettlementReportRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_farmer_settlements', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as FarmerSettlementReportRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const totals = useMemo(() => rows.reduce((t, r) => ({
    delivered: t.delivered + Number(r.delivered_grams),
    accepted: t.accepted + Number(r.accepted_grams),
    paid: t.paid + Number(r.payouts_paid_ugx),
    pending: t.pending + Number(r.payouts_pending_ugx),
  }), { delivered: 0, accepted: 0, paid: 0, pending: 0 }), [rows])

  const exportCsv = () => downloadCsv(`luba-farmer-settlements-${from}-to-${to}.csv`, [
    ['Farmer', 'Phone', 'Lots', 'Outright', 'Consignment', 'Delivered (kg)', 'Accepted (kg)', 'Rejected (kg)', 'Quarantined (kg)', 'Paid out (UGX)', 'Paid payouts', 'Pending payouts (UGX)', 'Last delivery'],
    ...rows.map((r) => [r.farmer_name, r.farmer_phone, r.lots_received, r.outright_lots, r.consignment_lots, r.delivered_grams / 1000, r.accepted_grams / 1000, r.rejected_grams / 1000, r.quarantined_grams / 1000, r.payouts_paid_ugx, r.payouts_paid_count, r.payouts_pending_ugx, r.last_delivery_at]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Farmer deliveries and payout status for the selected period. "Pending payouts" shows amounts currently requested/approved but not yet paid.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No farmer deliveries or payouts in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <>
          <Paper sx={{ p: 2 }}>
            <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Box><Typography variant="body2" color="text.secondary">Delivered</Typography><Typography variant="h6">{formatKg(totals.delivered)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Accepted</Typography><Typography variant="h6">{formatKg(totals.accepted)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Paid out</Typography><Typography variant="h6">{formatUGX(totals.paid)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Pending payouts</Typography><Typography variant="h6">{formatUGX(totals.pending)}</Typography></Box>
            </Stack>
          </Paper>
          <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <Cells>Farmer</Cells><Cells right>Lots</Cells><Cells right>Outright</Cells><Cells right>Consignment</Cells>
                  <Cells right>Delivered</Cells><Cells right>Accepted</Cells><Cells right>Rejected</Cells><Cells right>Quarantined</Cells>
                  <Cells right>Paid out</Cells><Cells right>Pending</Cells><Cells>Last delivery</Cells>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.farmer_id}>
                    <TableCell>
                      <Typography variant="body2">{r.farmer_name}</Typography>
                      <Typography variant="caption" color="text.secondary">{r.farmer_phone ?? ''}</Typography>
                    </TableCell>
                    <Cells right>{r.lots_received}</Cells>
                    <Cells right>{r.outright_lots}</Cells>
                    <Cells right>{r.consignment_lots}</Cells>
                    <Cells right>{formatKg(r.delivered_grams)}</Cells>
                    <Cells right>{formatKg(r.accepted_grams)}</Cells>
                    <Cells right>{formatKg(r.rejected_grams)}</Cells>
                    <Cells right>{formatKg(r.quarantined_grams)}</Cells>
                    <Cells right>{formatUGX(r.payouts_paid_ugx)}</Cells>
                    <Cells right>{r.payouts_pending_ugx ? formatUGX(r.payouts_pending_ugx) : '—'}</Cells>
                    <Cells>{r.last_delivery_at ? dateTime(r.last_delivery_at) : '—'}</Cells>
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
