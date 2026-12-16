import { Button, Stack, Typography } from '@mui/material'
import { usePrompt } from '../../components/usePrompt'
import { supabase } from '../../lib/supabase'
import { formatKg } from '../../lib/format'
import { writeOffState } from '../../lib/transferWriteOff'
import type { HubTransfer } from '../../lib/types'

type Result = PromiseLike<{ error: { message: string } | null }>

/**
 * Writing off stock that never arrived takes two admins: one proposes it, a different one
 * confirms it, and neither may be the person who dispatched or received the transfer.
 */
export default function TransferWriteOff({ t, me, busy, run, fail }: {
  t: HubTransfer
  me: string
  busy: boolean
  run: (id: string, fn: () => Result) => void
  fail: (message: string) => void
}) {
  const { ask, promptDialog } = usePrompt()
  const remaining = t.dispatched_grams - t.received_grams - t.discrepancy_grams
  const { proposed, blocked } = writeOffState(t, me)

  if (!proposed) {
    return (
      <>
        <Button size="small" color="warning" disabled={busy || blocked !== null} title={blocked ?? undefined}
          onClick={async () => {
            const v = await ask(
              `Propose writing off ${formatKg(remaining)} as lost in transit`, 'Propose write-off',
              [{ name: 'note', label: 'Reason (required). A different admin must confirm it.', required: true }])
            if (!v) return
            const note = v.note?.trim()
            if (!note) { fail('A discrepancy reason is required.'); return }
            run(t.id, () => supabase.rpc('propose_hub_transfer_discrepancy', { _transfer_id: t.id, _note: note }))
          }}>
          Propose write-off
        </Button>
        {promptDialog}
      </>
    )
  }

  const stale = t.discrepancy_proposed_grams !== remaining
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="warning.main">
        Write-off of {formatKg(t.discrepancy_proposed_grams)} proposed{t.discrepancy_proposal_note ? `: ${t.discrepancy_proposal_note}` : ''}
        {stale ? ` — ${formatKg(remaining)} is in transit now, so it has to be withdrawn and proposed again.` : ''}
      </Typography>
      <Stack direction="row" spacing={1}>
        <Button size="small" color="warning" variant="contained" disabled={busy || blocked !== null || stale} title={blocked ?? undefined}
          onClick={async () => {
            const v = await ask(
              `Confirm writing off ${formatKg(remaining)}`, 'Confirm write-off',
              [{ name: 'note', label: 'Reason (required)', required: true, initial: t.discrepancy_proposal_note ?? '' }])
            if (!v) return
            const note = v.note?.trim()
            if (!note) { fail('A discrepancy reason is required.'); return }
            run(t.id, () => supabase.rpc('close_hub_transfer_discrepancy', { _transfer_id: t.id, _note: note }))
          }}>
          Confirm write-off
        </Button>
        <Button size="small" color="inherit" disabled={busy}
          onClick={() => run(t.id, () => supabase.rpc('withdraw_hub_transfer_discrepancy', { _transfer_id: t.id }))}>
          Withdraw
        </Button>
      </Stack>
      {promptDialog}
    </Stack>
  )
}
