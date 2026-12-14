import { useEffect, useState } from 'react'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime, formatUGX } from '../../../lib/format'
import type { TransactionLogRow } from '../../../lib/types'
import { causeLabel } from './format'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

export function TransactionLog() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<TransactionLogRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_transaction_log', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as TransactionLogRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-transaction-log-${from}-to-${to}.csv`, [
    ['Date', 'Entry ID', 'Line ID', 'Type', 'Reference', 'Memo', 'Account', 'Owner', 'Owner email', 'Debit (UGX)', 'Credit (UGX)'],
    ...rows.map((r) => [r.created_at, r.entry_id, r.line_id, r.entry_type, r.reference, r.memo, r.account_type, r.owner_name, r.owner_email, r.debit_ugx, r.credit_ugx]),
  ])

  return (
    <Stack spacing={2}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        {picker}
        <Button size="small" variant="outlined" onClick={exportCsv} disabled={rows.length === 0}>Download CSV</Button>
      </Box>
      <Typography variant="body2" color="text.secondary">
        Full money ledger (journal lines) for the period. Read-only export for audit/regulatory review.
      </Typography>
      {!valid && <Alert severity="info">Choose a start date that is not after the end date.</Alert>}
      {valid && loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {valid && !loading && !error && rows.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No transactions in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper} sx={{ maxHeight: 560 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <Cells>Date</Cells><Cells>Type</Cells><Cells>Account</Cells><Cells>Owner</Cells>
                <Cells>Reference</Cells><Cells right>Debit</Cells><Cells right>Credit</Cells><TableCell>Memo</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.line_id}>
                  <Cells>{dateTime(r.created_at)}</Cells>
                  <Cells>{causeLabel(r.entry_type)}</Cells>
                  <Cells>{causeLabel(r.account_type)}</Cells>
                  <TableCell>
                    <Typography variant="body2">{r.owner_name ?? '—'}</Typography>
                    {r.owner_email && <Typography variant="caption" color="text.secondary">{r.owner_email}</Typography>}
                  </TableCell>
                  <Cells>{r.reference ?? '—'}</Cells>
                  <Cells right>{r.debit_ugx ? formatUGX(r.debit_ugx) : ''}</Cells>
                  <Cells right>{r.credit_ugx ? formatUGX(r.credit_ugx) : ''}</Cells>
                  <TableCell sx={{ maxWidth: 260 }}>{r.memo ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
