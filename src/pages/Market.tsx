import { useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import { Alert, Box, Button, LinearProgress, Paper, Stack, Typography } from '@mui/material'
import { useAuth } from '../auth/AuthProvider'
import { useMarketData } from '../lib/useMarketData'
import { formatKg, formatUGX } from '../lib/format'
import { brand } from '../theme'
import TradeDialog from './TradeDialog'
import type { CurrentPrice } from '../lib/types'

export default function Market() {
  const { profile } = useAuth()
  const { prices, hubs, stock, wallet, loading, error, reload } = useMarketData()
  const [buying, setBuying] = useState<CurrentPrice | null>(null)
  const canTrade = profile?.kyc_status === 'approved'

  const stockFor = (commodityId: string) => {
    const byHub: Record<string, number> = {}
    stock.filter((s) => s.commodity_id === commodityId && s.available_grams > 0)
      .forEach((s) => { byHub[s.hub_id] = s.available_grams })
    return byHub
  }

  const updated = prices.length
    ? new Date(Math.max(...prices.map((p) => new Date(p.published_at).getTime())))
    : null

  return (
    <Stack spacing={3}>
      <div>
        <Typography variant="h1">Today’s prices</Typography>
        <Typography color="text.secondary">
          {updated ? `Updated ${updated.toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' })}` : 'Prices are published at 9:00 and 21:00.'}
          {' '}Wallet: {formatUGX(wallet)}
        </Typography>
      </div>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {!canTrade && profile && <Alert severity="info">Verify your identity to start buying.</Alert>}

      <Paper sx={{ p: 2.5 }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <Box sx={{ flex: 1, minWidth: 200 }}>
            <Typography sx={{ fontWeight: 600 }}>Other investors are selling too</Typography>
            <Typography variant="body2" color="text.secondary">
              Priced by the investors themselves — sometimes below Luba's price, sometimes above it.
            </Typography>
          </Box>
          <Button component={RouterLink} to="/marketplace" variant="outlined">See the marketplace</Button>
        </Stack>
      </Paper>
      {!loading && prices.length === 0 && (
        <Paper sx={{ p: 3 }}><Typography>No produce is on sale yet. Check back after the next price update.</Typography></Paper>
      )}

      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr', md: '1fr 1fr 1fr' } }}>
        {prices.map((p) => {
          const byHub = stockFor(p.commodity_id)
          const total = Object.values(byHub).reduce((a, b) => a + b, 0)
          return (
            <Paper key={p.commodity_id} sx={{ p: 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Typography variant="h3" component="h2">{p.name}</Typography>
              <div>
                <Typography sx={{ fontFamily: '"Playfair Display", Georgia, serif', fontSize: '2.2rem', fontWeight: 700, lineHeight: 1.1, color: brand.field }}>
                  {formatUGX(p.buy_price_per_kg_ugx)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  per kg to buy · {formatUGX(p.sell_price_per_kg_ugx)} per kg to sell
                </Typography>
              </div>
              <Box sx={{ height: 4, borderRadius: 2, bgcolor: brand.maize, opacity: total > 0 ? 1 : 0.3 }} />
              <Typography variant="body2" color="text.secondary">
                {total > 0 ? `${formatKg(total)} available` : 'Out of stock'}
              </Typography>
              <Button variant="contained" disabled={!canTrade || total === 0} onClick={() => setBuying(p)}>
                Buy {p.name.toLowerCase()}
              </Button>
            </Paper>
          )
        })}
      </Box>

      {buying && (
        <TradeDialog
          open side="buy"
          commodityId={buying.commodity_id}
          commodityName={buying.name}
          hubs={hubs.filter((h) => (stockFor(buying.commodity_id)[h.id] ?? 0) > 0)}
          maxGramsByHub={stockFor(buying.commodity_id)}
          onClose={() => setBuying(null)}
          onDone={() => void reload()}
        />
      )}
    </Stack>
  )
}
