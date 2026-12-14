import { useEffect, useMemo, useState } from 'react'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { formatKg } from '../../../lib/format'
import type { InventoryRow } from '../../../lib/types'
import { kampalaDay } from './useRange'
import { Cells } from './Cells'

// ---------------------------------------------------------------------------

export function Inventory() {
  const [rows, setRows] = useState<InventoryRow[]>([])
  const [names, setNames] = useState(new Map<string, string>())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void Promise.all([
      supabase.rpc('report_inventory'),
      supabase.from('hubs').select('id, name'),
      supabase.from('commodities').select('id, name'),
    ]).then(([r, h, c]) => {
      if (!active) return
      setError((r.error ?? h.error ?? c.error)?.message ?? null)
      setRows((r.data ?? []) as InventoryRow[])
      setNames(new Map([...(h.data ?? []), ...(c.data ?? [])].map((x) => [x.id as string, x.name as string])))
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const totals = useMemo(() => {
    const t = { luba: 0, farmer: 0, investor: 0, reserved: 0, quarantined: 0, transit: 0, total: 0 }
    for (const r of rows) {
      t.luba += r.luba_available; t.farmer += r.farmer_available; t.investor += r.investor_available
      t.reserved += r.investor_reserved + r.other_reserved; t.quarantined += r.quarantined
      t.transit += r.in_transit; t.total += r.total_grams
    }
    return t
  }, [rows])

  const exportCsv = () => downloadCsv(`luba-inventory-${kampalaDay()}.csv`, [
    ['Hub', 'Commodity', 'Luba available (kg)', 'Farmer available (kg)', 'Investor available (kg)',
      'Reserved (kg)', 'Quarantined (kg)', 'In transit (kg)', 'Total (kg)'],
    ...rows.map((r) => [names.get(r.hub_id), names.get(r.commodity_id), r.luba_available / 1000, r.farmer_available / 1000,
      r.investor_available / 1000, (r.investor_reserved + r.other_reserved) / 1000, r.quarantined / 1000,
      r.in_transit / 1000, r.total_grams / 1000]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2 }}>
        <Typography variant="body2" color="text.secondary">Stock at every hub right now, by who owns it and its state.</Typography>
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {!loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No stock is held at any hub.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <Cells>Hub</Cells><Cells>Commodity</Cells>
                <Cells right>Luba</Cells><Cells right>Farmers</Cells><Cells right>Investors</Cells>
                <Cells right>Reserved</Cells><Cells right>Quarantined</Cells><Cells right>In transit</Cells><Cells right>Total</Cells>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.hub_id}-${r.commodity_id}`}>
                  <Cells>{names.get(r.hub_id)}</Cells><Cells>{names.get(r.commodity_id)}</Cells>
                  <Cells right>{formatKg(r.luba_available)}</Cells><Cells right>{formatKg(r.farmer_available)}</Cells>
                  <Cells right>{formatKg(r.investor_available)}</Cells>
                  <Cells right>{formatKg(r.investor_reserved + r.other_reserved)}</Cells>
                  <Cells right>{r.quarantined > 0 ? <Chip size="small" color="warning" label={formatKg(r.quarantined)} /> : formatKg(0)}</Cells>
                  <Cells right>{formatKg(r.in_transit)}</Cells>
                  <Cells right><strong>{formatKg(r.total_grams)}</strong></Cells>
                </TableRow>
              ))}
              <TableRow>
                <Cells><strong>All hubs</strong></Cells><Cells>{' '}</Cells>
                <Cells right><strong>{formatKg(totals.luba)}</strong></Cells><Cells right><strong>{formatKg(totals.farmer)}</strong></Cells>
                <Cells right><strong>{formatKg(totals.investor)}</strong></Cells><Cells right><strong>{formatKg(totals.reserved)}</strong></Cells>
                <Cells right><strong>{formatKg(totals.quarantined)}</strong></Cells><Cells right><strong>{formatKg(totals.transit)}</strong></Cells>
                <Cells right><strong>{formatKg(totals.total)}</strong></Cells>
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
