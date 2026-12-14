import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, LinearProgress, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { downloadCsv } from '../../../lib/csv'
import { dateTime } from '../../../lib/format'
import type { KycAuditRow } from '../../../lib/types'
import { Cells } from './Cells'
import { useRange } from './useRange'

// ---------------------------------------------------------------------------

const decisionColor = { approved: 'success', rejected: 'error', pending: 'default' } as const

export function KycTrail() {
  const { from, to, valid, picker } = useRange()
  const [rows, setRows] = useState<KycAuditRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!valid) return
    let active = true
    void supabase.rpc('report_kyc_audit', { _from: from, _to: to }).then(({ data, error: e }) => {
      if (!active) return
      setError(e?.message ?? null)
      setRows((data ?? []) as KycAuditRow[])
      setLoading(false)
    })
    return () => { active = false }
  }, [from, to, valid])

  const exportCsv = () => downloadCsv(`luba-kyc-audit-${from}-to-${to}.csv`, [
    ['Submitted', 'Applicant', 'Email', 'Type', 'Decision', 'Decided', 'Decided by', 'Note', 'Identity check reference'],
    ...rows.map((r) => [r.submitted_at, r.applicant_name, r.applicant_email, r.applicant_type, r.status, r.reviewed_at,
      r.reviewer_name, r.review_note, r.nira_verification_id]),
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
        <Paper sx={{ p: 3 }}><Typography color="text.secondary">No identity checks were submitted in this period.</Typography></Paper>
      )}
      {rows.length > 0 && (
        <TableContainer component={Paper}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <Cells>Submitted</Cells><Cells>Applicant</Cells><Cells>Decision</Cells><Cells>Decided</Cells><Cells>By</Cells><TableCell>Note</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.submission_id}>
                  <Cells>{dateTime(r.submitted_at)}</Cells>
                  <TableCell>
                    <Typography variant="body2">{r.applicant_name}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.applicant_email} · {r.applicant_type}</Typography>
                  </TableCell>
                  <Cells><Chip size="small" color={decisionColor[r.status]} label={r.status} /></Cells>
                  <Cells>{r.reviewed_at ? dateTime(r.reviewed_at) : '—'}</Cells>
                  <Cells>{r.reviewer_name ?? '—'}</Cells>
                  <TableCell>{r.review_note ?? ''}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Stack>
  )
}
