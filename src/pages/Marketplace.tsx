import { useCallback, useEffect, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, LinearProgress, MenuItem, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import { dateOnly, feeFromBps, formatKg, formatUGX, kgToGrams, valueOf, valueOfNearest } from '../lib/format'
import { brand } from '../theme'
import type { FeePayer, MarketListing, MyListing, MyOffer } from '../lib/types'
import { bpsAsPercent } from './admin/settingsFields'


interface Holding { hubId: string; hubName: string; commodityId: string; commodityName: string; grams: number }

async function loadMarket(userId: string | undefined) {
  const [m, mine, offers, hb, h, p] = await Promise.all([
    supabase.rpc('list_marketplace'),
    supabase.rpc('get_my_listings'),
    supabase.rpc('get_my_offers'),
    userId
      ? supabase.from('holding_balances').select('*').eq('investor_id', userId).gt('grams', 0)
      : Promise.resolve({ data: [], error: null }),
    supabase.from('hubs').select('id, code, name, district').eq('is_active', true),
    supabase.from('current_prices').select('*').eq('is_active', true),
  ])
  const error = [m, mine, offers, hb, h].find((r) => r.error)?.error?.message ?? null
  const prices = (p.data ?? []) as { commodity_id: string; name: string }[]
  const hubs = (h.data ?? []) as { id: string; name: string }[]
  const holdings = ((hb.data ?? []) as { hub_id: string; commodity_id: string; available_grams: number | null }[])
    .map((r) => ({
      hubId: r.hub_id,
      hubName: hubs.find((x) => x.id === r.hub_id)?.name ?? 'Hub',
      commodityId: r.commodity_id,
      commodityName: prices.find((x) => x.commodity_id === r.commodity_id)?.name ?? 'Commodity',
      grams: Number(r.available_grams ?? 0),
    }))
    .filter((r) => r.grams > 0)
  return {
    error,
    listings: (m.data ?? []) as MarketListing[],
    mine: (mine.data ?? []) as MyListing[],
    offers: (offers.data ?? []) as MyOffer[],
    holdings,
  }
}

/**
 * The marketplace: investors buying from and selling to each other.
 *
 * The screen is organised around one fact — a trade here is money between two
 * people Luba has never introduced — so it says plainly who gets what:
 *
 *  - what the seller receives (the price, in full),
 *  - what the buyer pays (the price plus Luba's fee, stated separately so it never
 *    looks like the seller's cut),
 *  - and that produce does not move. Both parties hold at the same hub, so what
 *    changes is who owns the same grain.
 *
 * A listing is reserved while it lives, so the screen shows what is held rather
 * than pretending it is still available to sell elsewhere.
 */
export default function Marketplace() {
  const userId = useAuth().session?.user.id
  const [data, setData] = useState<Awaited<ReturnType<typeof loadMarket>> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selling, setSelling] = useState(false)
  const [offering, setOffering] = useState<MarketListing | null>(null)
  const [answering, setAnswering] = useState<{ listing: MyListing; accept: boolean } | null>(null)
  const [withdrawing, setWithdrawing] = useState<string | null>(null)
  const [cancelling, setCancelling] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    const d = await loadMarket(userId)
    setData(d)
    setError(d.error)
    setLoading(false)
  }, [userId])

  useEffect(() => {
    let active = true
    void loadMarket(userId).then((d) => {
      if (!active) return
      setData(d); setError(d.error); setLoading(false)
    })
    return () => { active = false }
  }, [userId])

  /** A buyer can take back an offer the seller has not answered; the listing goes back on the market. */
  const withdraw = async (offerId: string) => {
    setWithdrawing(offerId); setActionError(null)
    const { error: e } = await supabase.rpc('withdraw_listing_offer', { _offer_id: offerId })
    setWithdrawing(null)
    if (e) return setActionError(e.message)
    await reload()
  }

  /** Taking a listing down frees the produce; a refusal (for example, an offer was just accepted) is shown above the list. */
  const cancel = async (listingId: string) => {
    setCancelling(listingId); setActionError(null)
    const { error: e } = await supabase.rpc('cancel_listing', { _listing_id: listingId })
    setCancelling(null)
    if (e) return setActionError(e.message)
    await reload()
  }

  const listings = data?.listings ?? []
  const others = listings.filter((l) => !l.is_mine)
  const mine = data?.mine ?? []
  const offers = data?.offers ?? []
  // A listing with two offers on it comes back from get_my_listings once per offer.
  const held = mine
    .filter((l) => l.status === 'active' || l.status === 'offer_pending')
    .filter((l, i, all) => all.findIndex((x) => x.listing_id === l.listing_id) === i)
  const offersToAnswer = mine.filter((l) => l.offer_status === 'pending')
  const myOpenOffers = offers.filter((o) => o.status === 'pending')

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}
      {actionError && <Alert severity="error" onClose={() => setActionError(null)}>{actionError}</Alert>}

      <Box>
        <Typography variant="h2" component="h1">Marketplace</Typography>
        <Typography color="text.secondary">
          Produce other investors are selling, and yours if you have some to sell. The price is
          between the two of you — Luba does not set it.
        </Typography>
      </Box>

      <Alert severity="info">
        Buying here moves ownership, not grain: both of you must hold that commodity at the same hub.
        The buyer pays from their wallet, and the money reaches the seller the moment the seller accepts.
      </Alert>

      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
        {data && data.holdings.length > 0 && (
          <Button variant="contained" onClick={() => setSelling(true)}>Sell something</Button>
        )}
        <Button component={RouterLink} to="/buyback" variant="outlined">Or sell back to Luba</Button>
      </Stack>
      {data && !loading && data.holdings.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          You can list produce here once you have some available to sell. Anything you hold that is
          already listed, or set aside for a collection, is not available.{' '}
          <RouterLink to="/market">Buy from Luba</RouterLink> to build up a holding.
        </Typography>
      )}

      {offersToAnswer.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Offers on your produce</Typography>
          <Stack spacing={2}>
            {offersToAnswer.map((l) => (
              <Paper key={l.offer_id ?? l.listing_id} sx={{ p: 2.5, borderLeft: `4px solid ${brand.field}` }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {formatKg(l.offer_grams ?? 0)} of {l.commodity}
                  </Typography>
                  <Chip size="small" color="warning" label="Waiting on you" />
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  {l.offer_buyer ?? 'An investor'} offers {formatUGX(l.offer_price_per_kg)} per kg —{' '}
                  <strong>{formatUGX(l.offer_net_ugx)}</strong> to you
                  {l.offer_fee_payer === 'seller' && (l.offer_fee_ugx ?? 0) > 0
                    ? `, after Luba's fee of ${formatUGX(l.offer_fee_ugx)}.`
                    : ', with no fee taken from you.'}
                </Typography>
                {l.offer_message && (
                  <Typography variant="body2" sx={{ mb: 1, fontStyle: 'italic' }}>“{l.offer_message}”</Typography>
                )}
                <Stack direction="row" spacing={1}>
                  <Button variant="contained" onClick={() => setAnswering({ listing: l, accept: true })}>
                    Accept {formatUGX(l.offer_net_ugx)}
                  </Button>
                  <Button onClick={() => setAnswering({ listing: l, accept: false })}>Decline</Button>
                </Stack>
              </Paper>
            ))}
          </Stack>
        </section>
      )}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>For sale now</Typography>
        {others.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}>
            <Typography color="text.secondary">
              Nothing is listed at the moment. When another investor lists produce, it appears here.
            </Typography>
          </Paper>
        ) : (
          <Stack spacing={2}>
            {others.map((l) => (
              <Paper key={l.listing_id} sx={{ p: 2.5 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {formatKg(l.grams)} of {l.commodity} at {l.hub}
                  </Typography>
                  {l.status === 'offer_pending' && <Chip size="small" label="An offer is in" />}
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {l.seller_name} asks {formatUGX(l.asking_price_per_kg)} per kg
                  {l.published_sell_ugx
                    ? ` · Luba sells at ${formatUGX(l.published_sell_ugx)}`
                    : ''}
                </Typography>
                {l.note && <Typography variant="body2" sx={{ mt: 1, fontStyle: 'italic' }}>“{l.note}”</Typography>}
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                  Listed until {dateOnly(l.expires_at)}
                </Typography>
                {data && !loading && !data.holdings.some((h) => h.hubName === l.hub && h.commodityName === l.commodity) && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                    To make an offer you need to hold some {l.commodity} at {l.hub}, because the produce
                    does not move. <RouterLink to="/market">Buy some from Luba</RouterLink> there first.
                  </Typography>
                )}
                <Button variant="contained" sx={{ mt: 2 }} onClick={() => setOffering(l)}>Make an offer</Button>
              </Paper>
            ))}
          </Stack>
        )}
      </section>

      {held.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Your listings</Typography>
          <Stack spacing={2}>
            {held.map((l) => (
              <Paper key={l.listing_id} sx={{ p: 2.5 }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 0.5, flexWrap: 'wrap' }}>
                  <Typography sx={{ fontWeight: 600 }}>
                    {formatKg(l.grams)} of {l.commodity} at {formatUGX(l.asking_price_per_kg)} per kg
                  </Typography>
                  <Chip size="small" label={l.offer_status === 'pending' ? 'Offer received' : 'On the market'} />
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                  Held for you until {dateOnly(l.expires_at)}. It is still yours, but it
                  cannot be listed again or collected while it is for sale.
                </Typography>
                <Button
                  color="warning"
                  disabled={cancelling === l.listing_id}
                  onClick={() => void cancel(l.listing_id)}
                >
                  {cancelling === l.listing_id ? 'Taking it down…' : 'Take it down'}
                </Button>
              </Paper>
            ))}
          </Stack>
        </section>
      )}

      {myOpenOffers.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Offers you have made</Typography>
          <Paper>
            {myOpenOffers.map((o, i) => (
              <Box key={o.offer_id}>
                {i > 0 && <Divider />}
                <Box sx={{ p: 2 }}>
                  <Typography variant="body2">
                    {formatKg(o.grams)} of {o.commodity} from {o.seller_name} at {formatUGX(o.price_per_kg)} per kg.
                    You pay <strong>{formatUGX(o.total_ugx)}</strong>
                    {o.fee_payer === 'buyer' && o.fee_ugx > 0 ? `, of which ${formatUGX(o.fee_ugx)} is Luba's fee` : ''}.
                    {o.fee_payer === 'seller' && o.fee_ugx > 0 ? ` Luba's fee of ${formatUGX(o.fee_ugx)} comes out of the seller's side, not yours.` : ''}
                    {' '}Waiting on them.
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    Nothing leaves your wallet unless they accept.
                  </Typography>
                  <Button
                    size="small" color="warning" sx={{ mt: 1 }}
                    disabled={withdrawing === o.offer_id}
                    onClick={() => void withdraw(o.offer_id)}
                  >
                    {withdrawing === o.offer_id ? 'Withdrawing…' : 'Withdraw offer'}
                  </Button>
                </Box>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      {selling && data && (
        <SellDialog
          holdings={data.holdings}
          onClose={() => setSelling(false)}
          onDone={() => { setSelling(false); void reload() }}
        />
      )}
      {offering && (
        <OfferDialog
          listing={offering}
          onClose={() => setOffering(null)}
          onDone={() => { setOffering(null); void reload() }}
        />
      )}
      {answering && (
        <AnswerDialog
          accept={answering.accept}
          listing={answering.listing}
          onClose={() => setAnswering(null)}
          onDone={() => { setAnswering(null); void reload() }}
        />
      )}
    </Stack>
  )
}

/**
 * Luba's marketplace fee and who bears it, from platform_settings, so the previews follow what
 * the server will charge. Each is null while loading or if it cannot be read: the dialogs then
 * say so instead of guessing.
 */
function useMarketplaceFee() {
  const [feeBps, setFeeBps] = useState<number | null>(null)
  const [payer, setPayer] = useState<FeePayer | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const { data } = await supabase.from('platform_settings').select('marketplace_fee_bps, marketplace_fee_payer').limit(1).maybeSingle()
      const row = data as { marketplace_fee_bps: number | null; marketplace_fee_payer: FeePayer | null } | null
      if (live && typeof row?.marketplace_fee_bps === 'number') setFeeBps(row.marketplace_fee_bps)
      if (live && row) setPayer(row.marketplace_fee_payer === 'seller' ? 'seller' : 'buyer')
    })()
    return () => { live = false }
  }, [])
  return { feeBps, payer }
}

function SellDialog({ holdings, onClose, onDone }: {
  holdings: Holding[]; onClose: () => void; onDone: () => void
}) {
  const [clientRequestId] = useState(() => crypto.randomUUID())
  const [pick, setPick] = useState(0)
  const [kg, setKg] = useState('')
  const [price, setPrice] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { feeBps, payer } = useMarketplaceFee()

  const holding = holdings[pick]
  const grams = kg.trim() === '' ? null : kgToGrams(Number(kg.replace(/,/g, '')))
  const perKg = price.trim() === '' ? null : Math.round(Number(price.replace(/,/g, '')))
  const problem =
    kg.trim() === '' || price.trim() === '' ? null
    : grams === null || !Number.isFinite(grams) || grams <= 0 ? 'Enter a quantity in kg.'
    : !Number.isFinite(perKg ?? NaN) || (perKg ?? 0) <= 0 ? 'Enter a price per kg.'
    : grams > (holding?.grams ?? 0) ? `You hold ${formatKg(holding?.grams ?? 0)} here.`
    : null
  const ready = grams !== null && perKg !== null && !problem && !!holding

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('create_listing', {
      _client_request_id: clientRequestId, _hub_id: holding.hubId, _commodity_id: holding.commodityId,
      _grams: grams, _asking_price_per_kg: perKg, _note: note.trim() || null, _days: null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Sell on the marketplace</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField select label="What" value={pick} onChange={(e) => setPick(Number(e.target.value))}>
            {holdings.map((h, i) => (
              <MenuItem key={`${h.hubId}:${h.commodityId}`} value={i}>
                {h.commodityName} at {h.hubName} — {formatKg(h.grams)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="How much, in kg" value={kg} onChange={(e) => setKg(e.target.value)} inputMode="decimal"
            error={!!problem} helperText={problem ?? `You hold ${formatKg(holding?.grams ?? 0)}`}
          />
          <TextField
            label="Your asking price, per kg" value={price} onChange={(e) => setPrice(e.target.value)}
            inputMode="numeric"
            helperText={grams && perKg ? `That is ${formatUGX(valueOf(grams, perKg))} for the lot` : 'You set the price; buyers may offer less.'}
          />
          <TextField
            label="Note for buyers (optional)" value={note} onChange={(e) => setNote(e.target.value)}
            multiline minRows={2}
          />
          <Alert severity="info">
            The produce is held while the listing runs. It is still yours until someone buys it, and if
            nobody does, it comes back to you when the listing expires.
            {payer === 'seller' && ` Luba's fee (${feeBps === null ? 'a percentage' : bpsAsPercent(feeBps)}) is taken from what you receive.`}
            {payer === 'buyer' && ' The buyer pays Luba\'s fee on top, so you receive your price in full.'}
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!ready || busy}>
          {busy ? 'Listing…' : 'List it'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function OfferDialog({ listing, onClose, onDone }: {
  listing: MarketListing; onClose: () => void; onDone: () => void
}) {
  const [kg, setKg] = useState((listing.grams / 1000).toString())
  const [price, setPrice] = useState(listing.asking_price_per_kg.toString())
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { feeBps, payer } = useMarketplaceFee()

  const grams = kgToGrams(Number(kg.replace(/,/g, '')))
  const perKg = Math.round(Number(price.replace(/,/g, '')))
  const gross = Number.isFinite(grams) && Number.isFinite(perKg) ? valueOfNearest(grams, perKg) : 0
  const fee = feeBps === null ? null : feeFromBps(gross, feeBps)
  const problem =
    !Number.isFinite(grams) || grams <= 0 ? 'Enter a quantity in kg.'
    : grams > listing.grams ? `That is ${formatKg(listing.grams)} in total.`
    : !Number.isFinite(perKg) || perKg <= 0 ? 'Enter a price per kg.'
    : null
  const ready = !problem

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('make_listing_offer', {
      _listing_id: listing.listing_id, _grams: grams, _price_per_kg: perKg,
      _message: message.trim() || null,
    })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>Offer on {listing.commodity}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <DialogContentText>
            {listing.seller_name} is asking {formatUGX(listing.asking_price_per_kg)} per kg at {listing.hub}.
            You may offer the same or less.
          </DialogContentText>
          <TextField
            label="How much, in kg" value={kg} onChange={(e) => setKg(e.target.value)} inputMode="decimal"
            error={!!problem} helperText={problem ?? `${formatKg(listing.grams)} available`}
          />
          <TextField
            label="Your price per kg" value={price} onChange={(e) => setPrice(e.target.value)}
            inputMode="numeric" helperText={`They are asking ${formatUGX(listing.asking_price_per_kg)}`}
          />
          <TextField
            label="Message (optional)" value={message} onChange={(e) => setMessage(e.target.value)}
            multiline minRows={2}
          />
          <Alert severity="info">
            {fee === null || payer === null
              ? `You pay ${formatUGX(gross)} to the seller${payer === 'seller' ? '. Luba\'s fee comes out of their side.' : ", plus Luba's fee."}`
              : payer === 'seller'
                ? `You pay ${formatUGX(gross)}. Luba's fee of ${formatUGX(fee)} comes out of the seller's side, not yours.`
                : `You pay ${formatUGX(gross + fee)}: ${formatUGX(gross)} to the seller and ${formatUGX(fee)} to Luba.`}
            {' '}The money leaves your wallet when they accept, so it has to be there then.
          </Alert>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={!ready || busy}>
          {busy ? 'Sending…' : 'Send offer'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

function AnswerDialog({ listing, accept, onClose, onDone }: {
  listing: MyListing; accept: boolean; onClose: () => void; onDone: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async () => {
    setBusy(true); setError(null)
    const { error: e } = accept
      ? await supabase.rpc('accept_listing_offer', { _offer_id: listing.offer_id })
      : await supabase.rpc('reject_listing_offer', { _offer_id: listing.offer_id, _reason: null })
    setBusy(false)
    if (e) return setError(e.message)
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{accept ? 'Accept the offer?' : 'Decline the offer?'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {accept ? (
            <>
              <DialogContentText>
                {formatKg(listing.offer_grams ?? 0)} of {listing.commodity} goes to {listing.offer_buyer}
                for <strong>{formatUGX(listing.offer_net_ugx)}</strong>, which lands in your wallet
                immediately.{' '}
                {listing.offer_fee_payer === 'seller' && (listing.offer_fee_ugx ?? 0) > 0
                  ? `Luba's fee of ${formatUGX(listing.offer_fee_ugx)} is already taken out of that.`
                  : "The buyer pays Luba's fee, not you."}{' '}
                This cannot be undone.
              </DialogContentText>
              <Alert severity="success">
                Accepting also takes the rest of that listing off the market. Any part of it that is not
                sold goes straight back to your available holdings.
              </Alert>
            </>
          ) : (
            <DialogContentText>
              Their offer is declined and your listing stays up for someone else. Nothing has moved.
            </DialogContentText>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Back</Button>
        <Button variant="contained" color={accept ? 'primary' : 'warning'} onClick={submit} disabled={busy}>
          {busy ? 'Working…' : accept ? 'Accept and get paid' : 'Decline'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
