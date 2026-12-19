import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Chip, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { useAuth } from '../auth/AuthProvider'
import { useMarketData } from '../lib/useMarketData'
import { dateOnly, formatKg, formatUGX, valueOf } from '../lib/format'
import { brand } from '../theme'
import { CompositionBar, Stat } from '../components/dashboard'
import { supabase } from '../lib/supabase'
import { useCollections } from '../lib/useCollections'
import { usePortfolio } from '../lib/usePortfolio'
import TradeDialog from './TradeDialog'
import CollectDialog from './CollectDialog'
import type { CollectionStatus, HoldingBalance } from '../lib/types'

const collectionChip: Partial<Record<CollectionStatus, { label: string; color: 'warning' | 'success' | 'error' | 'default' }>> = {
  requested: { label: 'Awaiting approval', color: 'warning' },
  approved: { label: 'Ready to collect', color: 'success' },
  locked: { label: 'On hold', color: 'error' },
  rejected: { label: 'Not approved', color: 'error' },
}

const kycMessage: Record<string, string> = {
  not_submitted: 'Verify your identity to start trading.',
  pending: 'Your identity documents are being reviewed. You can trade once they are approved.',
  rejected: 'Your identity verification was not approved. Please submit your documents again.',
}

export default function Dashboard() {
  const { profile } = useAuth()
  const { prices, hubs, holdings, wallet, loading, error, reload } = useMarketData()
  const [selling, setSelling] = useState<HoldingBalance | null>(null)
  const [collecting, setCollecting] = useState<HoldingBalance | null>(null)
  const { collections, error: collectionsError, reload: reloadCollections } = useCollections()
  const { rows: portfolio } = usePortfolio()
  const [cancelError, setCancelError] = useState<string | null>(null)
  // Collected and cancelled ones are history; the rest need the investor's attention.
  const openCollections = collections.filter((c) => c.status !== 'collected' && c.status !== 'cancelled')
  const verified = profile?.kyc_status === 'approved'
  const free = (h: HoldingBalance) => h.available_grams ?? 0

  const cancelCollection = async (id: string) => {
    setCancelError(null)
    const { error: e } = await supabase.rpc('cancel_collection', { _request_id: id })
    if (e) setCancelError(e.message)
    void reload()
    void reloadCollections()
  }

  // Portfolio totals come from the same RPC the Portfolio screen uses, so Home
  // can never quote a different number from the page it links to.
  const unrealised = portfolio.reduce((s, r) => s + r.unrealised_pnl_ugx, 0)
  const costBasis = portfolio.reduce((s, r) => s + r.cost_basis_ugx, 0)
  const uncosted = portfolio.some((r) => r.held_grams > 0 && r.cost_basis_ugx === 0)

  const priceOf = (commodityId: string) => prices.find((p) => p.commodity_id === commodityId)
  const hubName = (id: string) => hubs.find((h) => h.id === id)?.name ?? 'Hub'
  const portfolioValue = holdings.reduce(
    (sum, h) => sum + valueOf(h.grams, priceOf(h.commodity_id)?.sell_price_per_kg_ugx ?? 0), 0)

  // Value per commodity, for the composition bar. Same prices as the total above.
  const holdingsByCommodity = [...holdings.reduce((m, h) => {
    const p = priceOf(h.commodity_id)
    m.set(h.commodity_id, {
      label: p?.name ?? 'Commodity',
      value: (m.get(h.commodity_id)?.value ?? 0) + valueOf(h.grams, p?.sell_price_per_kg_ugx ?? 0),
    })
    return m
  }, new Map<string, { label: string; value: number }>()).values()]

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {(error || collectionsError) && <Alert severity="error">{error ?? collectionsError}</Alert>}
      {profile && profile.kyc_status !== 'approved' && (
        <Alert
          severity={profile.kyc_status === 'rejected' ? 'warning' : 'info'}
          action={profile.kyc_status !== 'pending' && (
            <Button component={RouterLink} to="/kyc" color="inherit" size="small">
              {profile.kyc_status === 'rejected' ? 'Submit again' : 'Verify now'}
            </Button>
          )}
        >
          {kycMessage[profile.kyc_status]}
        </Alert>
      )}

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
        <Stat label="Wallet balance" value={formatUGX(wallet)} accent={brand.leaf}
          action={<Button component={RouterLink} to="/wallet" size="small" sx={{ mt: 1, ml: -1 }}>Add money</Button>} />
        <Stat label="Your produce, at today’s sell price" value={formatUGX(portfolioValue)} accent={brand.maize}
          note={costBasis > 0
            ? `${unrealised >= 0 ? 'Up ' : 'Down '}${formatUGX(Math.abs(unrealised))} on what you paid${uncosted ? ' · some stock has no recorded cost' : ''}`
            : undefined}
          action={<Button component={RouterLink} to="/portfolio" size="small" sx={{ mt: 1, ml: -1 }}>Cost, gain and storage</Button>} />
      </Box>

      {portfolioValue > 0 && holdingsByCommodity.length > 1 && (
        <Paper sx={{ p: 2.5 }}>
          <Typography sx={{ fontWeight: 600, mb: 1 }}>What your produce is made of</Typography>
          <CompositionBar format={formatUGX} parts={holdingsByCommodity}
            ariaLabel="Share of your produce value by commodity" />
        </Paper>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your holdings</Typography>
        {holdings.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography sx={{ mb: 2 }}>You don’t hold any produce yet.</Typography>
            <Button component={RouterLink} to="/market" variant="contained">Go to the market</Button>
          </Paper>
        ) : (
          <Paper>
            {holdings.map((h, i) => {
              const price = priceOf(h.commodity_id)
              return (
                <Box key={`${h.commodity_id}-${h.hub_id}`}>
                  {i > 0 && <Divider />}
                  <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 600 }}>{price?.name ?? 'Commodity'}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {formatKg(h.grams)} at {hubName(h.hub_id)}
                        {free(h) < h.grams ? ` · ${formatKg(h.grams - free(h))} set aside for collection` : ''}
                      </Typography>
                    </Box>
                    <Typography sx={{ color: brand.field, fontWeight: 600 }}>
                      {formatUGX(valueOf(h.grams, price?.sell_price_per_kg_ugx ?? 0))}
                    </Typography>
                    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                      <Button variant="outlined" size="small" disabled={!price || !verified || free(h) <= 0}
                        onClick={() => setSelling(h)}>
                        Sell
                      </Button>
                      <Button size="small" disabled={!verified || free(h) <= 0} onClick={() => setCollecting(h)}>
                        Collect
                      </Button>
                    </Stack>
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>

      {openCollections.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your collections</Typography>
          {cancelError && <Alert severity="error" sx={{ mb: 1.5 }}>{cancelError}</Alert>}
          <Paper>
            {openCollections.map((c, i) => {
              const chip = collectionChip[c.status]
              return (
                <Box key={c.id}>
                  {i > 0 && <Divider />}
                  <Box sx={{ p: 2 }}>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                      <Typography sx={{ fontWeight: 600, flex: 1 }}>
                        {formatKg(c.grams)} {priceOf(c.commodity_id)?.name ?? ''} · {hubName(c.hub_id)}
                      </Typography>
                      {chip && <Chip size="small" label={chip.label} color={chip.color} />}
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      Collector: {c.collector_name}
                      {c.preferred_date ? ` · ${dateOnly(c.preferred_date)}` : ''}
                    </Typography>
                    {c.status === 'approved' && (
                      <Box sx={{ mt: 1 }}>
                        <Typography>
                          Collection code: <Box component="span" sx={{ fontWeight: 700, fontSize: '1.4rem', letterSpacing: '0.15em' }}>{c.collection_code}</Box>
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Share it only with the person collecting. Hub staff will ask for it.
                        </Typography>
                      </Box>
                    )}
                    {c.status === 'locked' && (
                      <Typography variant="body2" color="error">
                        Too many wrong codes were tried at the hub. Our team will contact you before this can be collected.
                      </Typography>
                    )}
                    {c.status === 'rejected' && c.note && (
                      <Typography variant="body2" color="error">{c.note} The produce is available in your holdings again.</Typography>
                    )}
                    {(c.status === 'requested' || c.status === 'approved') && (
                      <Button size="small" sx={{ ml: -1, mt: 0.5 }} onClick={() => void cancelCollection(c.id)}>Cancel request</Button>
                    )}
                  </Box>
                </Box>
              )
            })}
          </Paper>
        </section>
      )}

      <Box>
        <Button component={RouterLink} to="/notifications" size="small" color="inherit" sx={{ ml: -1, color: 'text.secondary' }}>
          Notification settings
        </Button>
      </Box>

      {collecting && (
        <CollectDialog
          hubId={collecting.hub_id} hubName={hubName(collecting.hub_id)}
          commodityId={collecting.commodity_id} commodityName={priceOf(collecting.commodity_id)?.name ?? ''}
          maxGrams={free(collecting)}
          onClose={() => setCollecting(null)}
          onDone={() => { void reload(); void reloadCollections() }}
        />
      )}

      {selling && (
        <TradeDialog
          open side="sell"
          commodityId={selling.commodity_id}
          commodityName={priceOf(selling.commodity_id)?.name ?? ''}
          hubs={hubs.filter((h) => h.id === selling.hub_id)}
          fixedHubId={selling.hub_id}
          maxGramsByHub={{ [selling.hub_id]: free(selling) }}
          onClose={() => setSelling(null)}
          onDone={() => void reload()}
        />
      )}
    </Stack>
  )
}
