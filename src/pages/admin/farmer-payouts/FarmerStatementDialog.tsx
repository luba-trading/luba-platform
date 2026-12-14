import { useEffect, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import { formatUGX } from '../../../lib/format'
import type { FarmerTotal, FarmerSettlementLine, FarmerSettlementStatement } from './types'

export default function FarmerStatementDialog({ farmer, onClose }: { farmer: FarmerTotal; onClose: () => void }) {
  const [stmt, setStmt] = useState<FarmerSettlementStatement | null>(null)
  const [lines, setLines] = useState<FarmerSettlementLine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void (async () => {
      const [s, l] = await Promise.all([
        supabase.rpc('get_farmer_settlement_statement', { _farmer_id: farmer.farmer_id }),
        supabase.rpc('list_farmer_settlement_lines', { _farmer_id: farmer.farmer_id, _limit: 100 }),
      ])
      if (!active) return
      setError((s.error ?? l.error)?.message ?? null)
      setStmt(((s.data ?? []) as FarmerSettlementStatement[])[0] ?? null)
      setLines((l.data ?? []) as FarmerSettlementLine[])
      setLoading(false)
    })()
    return () => { active = false }
  }, [farmer.farmer_id])

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Settlement statement — {farmer.farmer_name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {loading && <LinearProgress />}
          {error && <Alert severity="error">{error}</Alert>}
          {stmt && (
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="subtitle2" color="text.secondary" sx={{ mb: 1 }}>Final payable (posted ledger balance)</Typography>
              <Typography variant="h4" sx={{ mb: 2 }}>{formatUGX(stmt.net_amount_due_to_farmer_ugx)}</Typography>
              <Stack spacing={0.75}>
                <Typography variant="body2">Outright credit recorded: <b>{formatUGX(stmt.outright_credit_recorded_ugx)}</b> · paid {formatUGX(stmt.outright_credit_paid_ugx)} · outstanding {formatUGX(stmt.outright_credit_outstanding_ugx)}</Typography>
                <Typography variant="body2">Consignment advances taken: <b>{formatUGX(stmt.consignment_advances_taken_ugx)}</b> · recovered {formatUGX(stmt.consignment_advances_recovered_ugx)} · outstanding {formatUGX(stmt.consignment_advance_outstanding_ugx)}</Typography>
                <Typography variant="body2">Consignment stock value (priced, still held): <b>{formatUGX(stmt.consignment_priced_value_ugx)}</b>{stmt.consignment_unpriced_lots > 0 ? ` (${stmt.consignment_unpriced_lots} lot(s) not priced yet)` : ''}</Typography>
                <Typography variant="body2">Settlement deductions (commissions/charges/discounts): <b>{formatUGX(stmt.settlement_deductions_ugx ?? 0)}</b></Typography>
                <Typography variant="body2">Settlement credits (adjustments): <b>{formatUGX(stmt.settlement_credits_ugx ?? 0)}</b></Typography>
                <Typography variant="body2">Adjustments net (credits − deductions): <b>{formatUGX(stmt.settlement_adjustments_net_ugx ?? 0)}</b></Typography>
                <Typography variant="body2">Farmer payouts paid (all time): <b>{formatUGX(stmt.farmer_payouts_paid_ugx)}</b></Typography>
              </Stack>
              <Alert severity="info" sx={{ mt: 2 }}>
                Net due is the posted <b>farmer payable ledger balance</b> (source of truth). It reflects outright credits recorded, consignment buyouts, advance disbursements/recoveries, payments, and recorded settlement adjustments. Consignment stock value becomes payable when bought out/sold and settled.
              </Alert>
            </Paper>
          )}

          <Box>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Statement lines</Typography>
            {lines.length === 0 && !loading ? (
              <Typography variant="body2" color="text.secondary">No settlement activity recorded.</Typography>
            ) : (
              <Paper variant="outlined">
                {lines.map((l, i) => (
                  <Box key={`${l.occurred_at}-${l.line_kind}-${i}`}>
                    {i > 0 && <Divider />}
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ p: 1.5, alignItems: { sm: 'center' } }}>
                      <Box sx={{ flex: 1, minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.description}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {new Date(l.occurred_at).toLocaleString()}{l.reference ? ` · ref ${l.reference}` : ''} · {l.status.replace(/_/g, ' ')} · {l.line_kind.replace(/_/g, ' ')}
                        </Typography>
                      </Box>
                      <Typography variant="body2" sx={{ fontWeight: 600, whiteSpace: 'nowrap', color: (l.direction === 'advance_to_farmer' || l.direction === 'deduction_from_farmer') ? 'error.main' : 'text.primary' }}>
                        {(l.direction === 'advance_to_farmer' || l.direction === 'deduction_from_farmer') ? '− ' : l.direction === 'credit_to_farmer' ? '+ ' : ''}{formatUGX(l.amount_ugx)}
                      </Typography>
                    </Stack>
                  </Box>
                ))}
              </Paper>
            )}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
