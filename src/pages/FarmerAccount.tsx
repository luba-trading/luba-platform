import { useEffect, useState } from 'react'
import {
  Alert, Box, Chip, Divider, LinearProgress, Paper, Stack, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { formatKg, formatUGX } from '../lib/format'
import { brand } from '../theme'
import type { FarmerPayoutStatus, MyFarmerDelivery, MyFarmerOwed, MyFarmerPayout } from '../lib/types'

const dateOnly = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium' })

async function loadAll() {
  const [o, p, d] = await Promise.all([
    supabase.rpc('get_my_farmer_owed'),
    supabase.rpc('get_my_farmer_payouts'),
    supabase.rpc('get_my_farmer_deliveries'),
  ])
  return {
    error: (o.error ?? p.error ?? d.error)?.message ?? null,
    owed: ((o.data ?? []) as MyFarmerOwed[])[0] ?? null,
    payouts: (p.data ?? []) as MyFarmerPayout[],
    deliveries: (d.data ?? []) as MyFarmerDelivery[],
  }
}

const statusChip: Record<FarmerPayoutStatus, { label: string; color: 'warning' | 'info' | 'success' | 'default' }> = {
  requested: { label: 'Being checked', color: 'warning' },
  approved: { label: 'On its way', color: 'info' },
  paid: { label: 'Sent', color: 'success' },
  cancelled: { label: 'Cancelled', color: 'default' },
}

/**
 * A farmer's own page: what they delivered, what they are owed, and what has
 * been sent to them.
 *
 * The reason this exists at all is that a farmer's only way to know whether
 * they had been paid used to be to phone the hub. Everything here is read from
 * the caller's own records — there is no farmer id in a URL to tamper with, and
 * the database resolves who the caller is from their login or their verified
 * phone number.
 *
 * "Owed" and "on its way" are never added together: money that has been approved
 * but not sent is not in the farmer's pocket, and saying otherwise would be the
 * same dishonesty as calling an unrealised gain cash.
 */
export default function FarmerAccount() {
  const [owed, setOwed] = useState<MyFarmerOwed | null>(null)
  const [payouts, setPayouts] = useState<MyFarmerPayout[]>([])
  const [deliveries, setDeliveries] = useState<MyFarmerDelivery[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void loadAll().then((d) => {
      if (!active) return
      setError(d.error)
      setOwed(d.owed)
      setPayouts(d.payouts)
      setDeliveries(d.deliveries)
      setLoading(false)
    })
    return () => { active = false }
  }, [])

  const nothingRecorded = !loading && !owed && deliveries.length === 0 && payouts.length === 0

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Typography variant="h2" component="h1">
          {owed ? owed.farmer_name : 'Your deliveries'}
        </Typography>
        <Typography color="text.secondary">
          What you have delivered to Luba, what you are owed, and what has been sent to you.
        </Typography>
      </Box>

      {nothingRecorded && (
        <Paper sx={{ p: 3 }}>
          <Typography sx={{ mb: 0.5 }}>Nothing is recorded against this account yet.</Typography>
          <Typography variant="body2" color="text.secondary">
            If you have delivered produce to a hub, ask the hub staff to check that the phone
            number on your Luba account is the same one they registered for you.
          </Typography>
        </Paper>
      )}

      {owed && (
        <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
          <Paper sx={{ p: 2.5 }}>
            <Typography color="text.secondary">Owed to you now</Typography>
            <Typography variant="h2" component="p">{formatUGX(owed.owed_ugx)}</Typography>
            <Typography variant="body2" color="text.secondary">
              For produce Luba has bought from you and not yet paid for.
            </Typography>
          </Paper>
          <Paper sx={{ p: 2.5 }}>
            <Typography color="text.secondary">On its way</Typography>
            <Typography variant="h2" component="p" sx={{ color: brand.field }}>
              {formatUGX(owed.on_its_way_ugx)}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Approved for payment but not yet sent. It is not in your hands until it shows as Sent below.
            </Typography>
          </Paper>
        </Box>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Payments to you</Typography>
        {payouts.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">No payments yet.</Typography>
          </Paper>
        ) : (
          <Paper>
            {payouts.map((p, i) => {
              const chip = statusChip[p.status]
              return (
                <Box key={p.id}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{formatUGX(p.amount_ugx)}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {p.method === 'bank' ? 'To your bank account' : 'To your Mobile Money'}
                        {p.status === 'paid' && p.paid_at
                          ? ` · sent ${dateOnly.format(new Date(p.paid_at))}`
                          : ` · asked for ${dateOnly.format(new Date(p.requested_at))}`}
                      </Typography>
                      {p.status === 'paid' && p.reference && (
                        <Typography variant="body2" sx={{ mt: 0.5 }}>
                          Reference <strong>{p.reference}</strong> — quote this if the money has not arrived.
                        </Typography>
                      )}
                      {p.status === 'cancelled' && (
                        <Typography variant="body2" color="text.secondary">
                          Cancelled{p.cancel_reason ? `: ${p.cancel_reason}` : ''}. No money was sent.
                        </Typography>
                      )}
                    </Box>
                    <Chip size="small" label={chip.label} color={chip.color} />
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 0.5 }}>Your deliveries</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Produce you delivered on consignment, and how much of it is still at the hub. Luba buys it
          out of consignment, at the price agreed, and that is what creates the money owed to you.
        </Typography>
        {deliveries.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">No deliveries recorded yet.</Typography>
          </Paper>
        ) : (
          <Paper>
            {deliveries.map((d, i) => (
              <Box key={d.lot_code}>
                {i > 0 && <Divider />}
                <Box sx={{ p: 2 }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
                    <Typography sx={{ fontWeight: 600, flex: 1 }}>
                      {d.commodity}{d.quality_grade ? ` · grade ${d.quality_grade}` : ''}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {dateOnly.format(new Date(d.received_at))}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {d.hub} · {d.lot_code}
                  </Typography>
                  <Stack direction="row" spacing={3} sx={{ mt: 1, flexWrap: 'wrap' }}>
                    <Figure label="Accepted" value={formatKg(d.accepted_grams)} />
                    <Figure label="Still at the hub" value={formatKg(d.held_grams)} />
                    <Figure
                      label="Agreed price"
                      value={d.price_per_kg === null ? 'Not agreed yet' : `${formatUGX(d.price_per_kg)}/kg`}
                      muted={d.price_per_kg === null}
                    />
                  </Stack>
                </Box>
              </Box>
            ))}
          </Paper>
        )}
      </section>
    </Stack>
  )
}

function Figure({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary" component="div">{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 600 }} color={muted ? 'text.secondary' : undefined}>
        {value}
      </Typography>
    </Box>
  )
}
