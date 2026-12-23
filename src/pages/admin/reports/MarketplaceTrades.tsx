import { useEffect, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Table, TableBody, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime, formatKg, formatUGX } from '../../../lib/format'
import type { MarketplaceTradeRow } from '../../../lib/types'
import { Cells } from './Cells'
import { useRange } from './useRange'

export function MarketplaceTrades() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<MarketplaceTradeRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_marketplace_trades', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as MarketplaceTradeRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const fees = rows.reduce((n, r) => n + r.fee_ugx, 0)
  const value = rows.reduce((n, r) => n + r.gross_ugx, 0)

  const exportCsv = () => downloadCsv(`luba-marketplace-trades-${from}-to-${to}.csv`, [
    ['Date', 'Reference', 'Commodity', 'Hub', 'Seller', 'Buyer', 'Quantity (kg)', 'UGX/kg', 'Value', 'Fee', 'Fee paid by', 'Buyer paid', 'Seller received'],
    ...rows.map((r) => [r.traded_at, r.reference, r.commodity, r.hub, r.seller, r.buyer, r.grams / 1000, r.price_per_kg, r.gross_ugx, r.fee_ugx, r.fee_payer, r.buyer_paid_ugx, r.seller_received_ugx]),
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
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No marketplace trades in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <>
          <Typography>{rows.length} trades · {formatUGX(value)} traded · {formatUGX(fees)} fee revenue</Typography>
          <TableContainer component={Paper}>
            <Table size="small">
              <TableHead><TableRow><Cells>Date</Cells><Cells>Reference</Cells><Cells>Produce</Cells><Cells>Seller</Cells><Cells>Buyer</Cells><Cells right>Quantity</Cells><Cells right>Price / kg</Cells><Cells right>Value</Cells><Cells right>Fee</Cells><Cells>Fee paid by</Cells></TableRow></TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.offer_id}>
                    <Cells>{dateTime(r.traded_at)}</Cells><Cells>{r.reference}</Cells><Cells>{r.commodity}, {r.hub}</Cells><Cells>{r.seller}</Cells><Cells>{r.buyer}</Cells><Cells right>{formatKg(r.grams)}</Cells><Cells right>{formatUGX(r.price_per_kg)}</Cells><Cells right>{formatUGX(r.gross_ugx)}</Cells><Cells right>{formatUGX(r.fee_ugx)}</Cells><Cells>{r.fee_payer}</Cells>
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
