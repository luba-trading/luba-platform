import { useEffect, useState } from 'react'
import { Alert, Box, Button, Chip, Divider, Paper, Stack, Typography } from '@mui/material'
import { supabase } from '../lib/supabase'
import { dateTime, formatMsisdn, formatUGX } from '../lib/format'
import type { MomoDeposit } from '../lib/types'

/**
 * An awaiting deposit whose time has passed is expired for the investor even if the
 * five-minute sweeper has not marked it yet. The server decides the same way when a
 * payment arrives (migration 20261211242600), so the screen and the ledger agree.
 */
const effectiveStatus = (d: MomoDeposit, now: number) =>
  d.status === 'awaiting_payment' && new Date(d.expires_at).getTime() <= now ? 'expired' : d.status

async function loadDeposits() {
  const { data, error } = await supabase.rpc('get_my_momo_deposits')
  return { error: error?.message ?? null, deposits: (data ?? []) as MomoDeposit[], at: Date.now() }
}

interface Props {
  /** Changes when a deposit was just started, so the list reloads. */
  refreshKey: number
}

export default function MomoDeposits({ refreshKey }: Props) {
  const [deposits, setDeposits] = useState<MomoDeposit[]>([])
  const [error, setError] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)
  // When the list was read: "expired" is judged against this, not the clock during render.
  const [asOf, setAsOf] = useState(0)

  useEffect(() => {
    let active = true
    void loadDeposits().then((d) => {
      if (!active) return
      setError(d.error)
      setDeposits(d.deposits)
      setAsOf(d.at)
    })
    return () => { active = false }
  }, [refreshKey])

  const cancel = async (id: string) => {
    setCancelling(id)
    setError(null)
    const { error: e } = await supabase.rpc('cancel_momo_deposit', { _intent_id: id })
    // Reload either way (it may already be paid or expired), but keep the refusal on screen.
    const d = await loadDeposits()
    setDeposits(d.deposits)
    setAsOf(d.at)
    setError(e?.message ?? d.error)
    setCancelling(null)
  }

  // Paid ones show in Transactions; cancelled ones were the investor's own choice.
  const shown = deposits.filter((d) => d.status !== 'paid' && d.status !== 'cancelled')
  if (shown.length === 0 && !error) return null

  return (
    <section>
      <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your Mobile Money deposits</Typography>
      {error && <Alert severity="error" sx={{ mb: 1.5 }}>{error}</Alert>}
      <Paper>
        {shown.map((d, i) => {
          const status = effectiveStatus(d, asOf)
          const waiting = status === 'awaiting_payment'
          return (
            <Box key={d.id}>
              {i > 0 && <Divider />}
              <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600 }}>{formatUGX(d.amount_ugx)}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Ref <Box component="span" sx={{ fontFamily: 'monospace' }}>{d.reference}</Box>
                    {' · '}{d.momo_network === 'AIRTEL' ? 'Airtel' : 'MTN'} {formatMsisdn(d.momo_number)}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {waiting ? `Pay before ${dateTime(d.expires_at)}` : `Started ${dateTime(d.created_at)}`}
                  </Typography>
                  {status === 'expired' && (
                    <Typography variant="body2" color="text.secondary">
                      A payment of exactly this amount is still credited when we receive it. If you
                      paid and it has not appeared, contact Luba support and quote the reference.
                    </Typography>
                  )}
                  {waiting && (
                    <Button size="small" sx={{ ml: -1 }} disabled={cancelling === d.id}
                      onClick={() => void cancel(d.id)}>
                      Cancel deposit
                    </Button>
                  )}
                </Box>
                <Chip size="small" label={waiting ? 'Waiting for payment' : 'Expired'}
                  color={waiting ? 'warning' : 'default'} />
              </Stack>
            </Box>
          )
        })}
      </Paper>
    </section>
  )
}
