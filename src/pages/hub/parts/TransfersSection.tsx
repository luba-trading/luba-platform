import { useState } from 'react'
import { usePrompt } from '../../../components/usePrompt'
import { Alert, Box, Button, Chip, Divider, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../../../lib/supabase'
import TransferWriteOff from '../../admin/TransferWriteOff'
import { dateTime, formatKg } from '../../../lib/format'
import type { HubTransfer } from '../../../lib/types'

export default function TransfersSection({ hubId, isAdmin, userId, loading, transfers, reload }: {
  hubId: string; isAdmin: boolean; userId: string; loading: boolean; transfers: HubTransfer[]; reload: () => Promise<void>
}) {
  const [transferBusy, setTransferBusy] = useState<string | null>(null)
  const [transferError, setTransferError] = useState<string | null>(null)
  const { ask, promptDialog } = usePrompt()
  const runTransferAction = async (label: string, fn: () => PromiseLike<{ error: { message: string } | null }>) => {
    setTransferError(null)
    setTransferBusy(label)
    const { error: e } = await fn()
    setTransferBusy(null)
    if (e) { setTransferError(e.message); return }
    await reload()
  }

  return (
    <>
          <section id="hub-transfers">
            <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Transfers</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Move stock between hubs. Stock is unavailable for sale while in transit. Receiving creates a new lot at the destination hub.
            </Typography>
            {transferError && <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setTransferError(null)}>{transferError}</Alert>}
            {transfers.length === 0 && !loading ? (
              <Paper sx={{ p: 3 }}><Typography color="text.secondary">No transfers for this hub yet.</Typography></Paper>
            ) : transfers.length > 0 ? (
              <Paper>
                {transfers.map((t, i) => {
                  const outgoing = t.source_hub_id === hubId
                  const incoming = t.destination_hub_id === hubId
                  const busy = transferBusy === t.id
                  const remaining = t.dispatched_grams - t.received_grams - t.discrepancy_grams
                  return (
                    <Box key={t.id}>
                      {i > 0 && <Divider />}
                      <Stack spacing={1} sx={{ p: 2 }}>
                        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }} useFlexGap>
                          <Typography sx={{ fontWeight: 600, flex: 1 }}>
                            {formatKg(t.requested_grams)} {t.commodity_name}
                          </Typography>
                          <Chip size="small" label={t.status.replace(/_/g, ' ')} color={
                            t.status === 'received' ? 'success'
                              : t.status === 'in_transit' || t.status === 'partially_received' ? 'warning'
                              : t.status === 'cancelled' ? 'default'
                              : 'info'
                          } />
                          {outgoing && <Chip size="small" variant="outlined" label={`To ${t.destination_hub_name}`} />}
                          {incoming && <Chip size="small" variant="outlined" label={`From ${t.source_hub_name}`} />}
                        </Stack>
                        <Typography variant="body2" color="text.secondary">
                          {t.source_hub_name} → {t.destination_hub_name} · {t.owner_kind} stock · {dateTime(t.requested_at)}
                          {t.reference ? ` · Ref ${t.reference}` : ''}
                        </Typography>
                        {t.dispatched_grams > 0 && (
                          <Typography variant="body2" color="text.secondary">
                            Dispatched {formatKg(t.dispatched_grams)}
                            {t.received_grams > 0 ? ` · received ${formatKg(t.received_grams)}` : ''}
                            {t.discrepancy_grams > 0 ? ` · discrepancy ${formatKg(t.discrepancy_grams)}` : ''}
                            {remaining > 0 ? ` · ${formatKg(remaining)} still in transit` : ''}
                          </Typography>
                        )}
                        {t.note && <Typography variant="body2" color="text.secondary">Note: {t.note}</Typography>}
                        {t.receipt_note && <Typography variant="body2" color="text.secondary">Receipt note: {t.receipt_note}</Typography>}
                        {t.cancel_reason && <Typography variant="body2" color="text.secondary">Cancel reason: {t.cancel_reason}</Typography>}
                        <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
                          {isAdmin && t.status === 'requested' && (
                            <Button size="small" variant="contained" disabled={busy || transferBusy !== null}
                              onClick={() => void runTransferAction(t.id, () => supabase.rpc('approve_hub_transfer', { _transfer_id: t.id }))}>
                              Approve
                            </Button>
                          )}
                          {outgoing && t.status === 'approved' && (
                            <Button size="small" variant="contained" disabled={busy || transferBusy !== null}
                              onClick={() => void runTransferAction(t.id, () => supabase.rpc('dispatch_hub_transfer', { _transfer_id: t.id }))}>
                              Dispatch
                            </Button>
                          )}
                          {incoming && (t.status === 'in_transit' || t.status === 'partially_received') && (
                            <Button size="small" variant="contained" disabled={busy || transferBusy !== null}
                              onClick={async () => {
                                const v = await ask('Receive transfer', 'Receive', [
                                  { name: 'kg', label: 'Kilograms received', type: 'number', required: true, initial: String(remaining / 1000) },
                                  { name: 'note', label: 'Receipt note (optional)' },
                                ])
                                if (!v) return
                                const grams = Math.round(Number(v.kg) * 1000)
                                if (!Number.isFinite(grams) || grams <= 0) { setTransferError('Enter a valid quantity in kg.'); return }
                                void runTransferAction(t.id, () => supabase.rpc('receive_hub_transfer', {
                                  _transfer_id: t.id, _received_grams: grams, _receipt_condition: null, _receipt_note: v.note || null,
                                }))
                              }}>
                              Receive
                            </Button>
                          )}
                          {(outgoing || isAdmin) && (t.status === 'requested' || t.status === 'approved') && (
                            <Button size="small" color="inherit" disabled={busy || transferBusy !== null}
                              onClick={async () => {
                                const v = await ask('Cancel this transfer?', 'Cancel transfer', [{ name: 'reason', label: 'Reason (optional)' }])
                                if (v) void runTransferAction(t.id, () => supabase.rpc('cancel_hub_transfer', { _transfer_id: t.id, _reason: v.reason || null }))
                              }}>
                              Cancel
                            </Button>
                          )}
                          {isAdmin && (t.status === 'in_transit' || t.status === 'partially_received') && remaining > 0 && (
                            <TransferWriteOff t={t} me={userId} busy={busy || transferBusy !== null}
                              run={(id, fn) => void runTransferAction(id, fn)} fail={setTransferError} />
                          )}
                        </Stack>
                      </Stack>
                    </Box>
                  )
                })}
              </Paper>
            ) : null}
          </section>
      {promptDialog}
    </>
  )
}
