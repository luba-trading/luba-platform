import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Table, TableBody, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { formatKg } from '../../../lib/format'
import type { StockMovementReportRow } from '../../../lib/types'
import { causeLabel } from './format'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

export function StockMovements() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<StockMovementReportRow[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void Promise.all([
      supabase.rpc('report_stock_movements', { _from: from, _to: to }),
      supabase.from('hubs').select('id, name'),
      supabase.from('commodities').select('id, name'),
    ]).then(([r, h, c]) => {
      if (!active) return
      setError((r.error ?? h.error ?? c.error)?.message ?? null)
      setRows((r.data ?? []) as StockMovementReportRow[])
      setNames(new Map([...(h.data ?? []), ...(c.data ?? [])].map((x) => [x.id as string, x.name as string])))
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const totals = useMemo(() => rows.reduce((t, r) => ({
    in: t.in + Number(r.grams_in), out: t.out + Number(r.grams_out), moves: t.moves + Number(r.movements),
  }), { in: 0, out: 0, moves: 0 }), [rows])

  const exportCsv = () => downloadCsv(`luba-stock-movements-${from}-to-${to}.csv`, [
    ['Day', 'Hub', 'Commodity', 'Movement', 'Owner', 'State', 'Movements', 'Kg in', 'Kg out'],
    ...rows.map((r) => [r.day, names.get(r.hub_id), names.get(r.commodity_id), r.movement_type, r.owner_kind, r.state, r.movements, r.grams_in / 1000, r.grams_out / 1000]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Stock movement ledger grouped by day, hub, commodity, movement type, owner and state. Use this for hub throughput and movement review.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No stock movements in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <>
          <Paper sx={{ p: 2 }}>
            <Stack direction="row" spacing={3} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Box><Typography variant="body2" color="text.secondary">Movements</Typography><Typography variant="h6">{totals.moves}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Quantity in</Typography><Typography variant="h6">{formatKg(totals.in)}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">Quantity out</Typography><Typography variant="h6">{formatKg(totals.out)}</Typography></Box>
            </Stack>
          </Paper>
          <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <Cells>Day</Cells><Cells>Hub</Cells><Cells>Commodity</Cells><Cells>Movement</Cells>
                  <Cells>Owner</Cells><Cells>State</Cells><Cells right>Count</Cells><Cells right>Kg in</Cells><Cells right>Kg out</Cells>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r, i) => (
                  <TableRow key={`${r.day}-${r.hub_id}-${r.commodity_id}-${r.movement_type}-${r.owner_kind}-${r.state}-${i}`}>
                    <Cells>{r.day}</Cells>
                    <Cells>{names.get(r.hub_id) ?? r.hub_id}</Cells>
                    <Cells>{names.get(r.commodity_id) ?? r.commodity_id}</Cells>
                    <Cells>{causeLabel(r.movement_type)}</Cells>
                    <Cells>{r.owner_kind}</Cells>
                    <Cells>{r.state}</Cells>
                    <Cells right>{r.movements}</Cells>
                    <Cells right>{r.grams_in ? formatKg(r.grams_in) : ''}</Cells>
                    <Cells right>{r.grams_out ? formatKg(r.grams_out) : ''}</Cells>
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
