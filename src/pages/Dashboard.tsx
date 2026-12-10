import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, Divider, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { useAuth } from '../auth/AuthProvider'
import { useMarketData } from '../lib/useMarketData'
import { formatKg, formatUGX, valueOf } from '../lib/format'
import { brand } from '../theme'
import TradeDialog from './TradeDialog'
import type { HoldingBalance } from '../lib/types'

const kycMessage: Record<string, string> = {
  not_submitted: 'Verify your identity to start trading.',
  pending: 'Your identity documents are being reviewed. You can trade once they are approved.',
  rejected: 'Your identity verification was not approved. Please submit your documents again.',
}

export default function Dashboard() {
  const { profile } = useAuth()
  const { prices, hubs, holdings, wallet, loading, error, reload } = useMarketData()
  const [selling, setSelling] = useState<HoldingBalance | null>(null)

  const priceOf = (commodityId: string) => prices.find((p) => p.commodity_id === commodityId)
  const hubName = (id: string) => hubs.find((h) => h.id === id)?.name ?? 'Hub'
  const portfolioValue = holdings.reduce(
    (sum, h) => sum + valueOf(h.grams, priceOf(h.commodity_id)?.sell_price_per_kg_ugx ?? 0), 0)

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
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
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Wallet balance</Typography>
          <Typography variant="h2" component="p">{formatUGX(wallet)}</Typography>
          <Button component={RouterLink} to="/wallet" size="small" sx={{ mt: 1, ml: -1 }}>Add money</Button>
        </Paper>
        <Paper sx={{ p: 2.5 }}>
          <Typography color="text.secondary">Holdings value at today’s sell price</Typography>
          <Typography variant="h2" component="p">{formatUGX(portfolioValue)}</Typography>
        </Paper>
      </Box>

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
                      </Typography>
                    </Box>
                    <Typography sx={{ color: brand.field, fontWeight: 600 }}>
                      {formatUGX(valueOf(h.grams, price?.sell_price_per_kg_ugx ?? 0))}
                    </Typography>
                    <Button variant="outlined" size="small" disabled={!price || profile?.kyc_status !== 'approved'}
                      onClick={() => setSelling(h)}>
                      Sell
                    </Button>
                  </Stack>
                </Box>
              )
            })}
          </Paper>
        )}
      </section>

      {selling && (
        <TradeDialog
          open side="sell"
          commodityId={selling.commodity_id}
          commodityName={priceOf(selling.commodity_id)?.name ?? ''}
          hubs={hubs.filter((h) => h.id === selling.hub_id)}
          fixedHubId={selling.hub_id}
          maxGramsByHub={{ [selling.hub_id]: selling.grams }}
          onClose={() => setSelling(null)}
          onDone={() => void reload()}
        />
      )}
    </Stack>
  )
}
