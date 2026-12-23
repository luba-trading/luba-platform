import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MarketListing, MyListing, MyOffer } from '../lib/types'

type Result = { data?: unknown; error: { message: string } | null }

const sb = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, Result>,
}))

/** A query builder that can be chained any way the screen likes and awaited at any point. */
function query(table: string) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  const result = () => sb.tables[table] ?? { data: [], error: null }
  for (const m of ['select', 'eq', 'gt', 'limit']) chain[m] = self
  chain.maybeSingle = () => Promise.resolve(result())
  chain.then = (resolve: (r: Result) => unknown) => resolve(result())
  return chain
}
vi.mock('../lib/supabase', () => ({ supabase: { rpc: sb.rpc, from: (t: string) => query(t) } }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'inv-1' } } }) }))

const { default: Marketplace } = await import('./Marketplace')

const listing = (over: Partial<MarketListing> = {}): MarketListing => ({
  listing_id: 'lst-1', seller_name: 'Aelle Okello', is_mine: false, hub: 'Mbale Hub', commodity: 'Maize',
  grams: 100_000, asking_price_per_kg: 1_500, published_sell_ugx: null, note: null, status: 'active',
  expires_at: '2026-12-30T00:00:00Z', created_at: '2026-12-10T08:00:00Z', ...over,
})

const myListing = (over: Partial<MyListing> = {}): MyListing => ({
  listing_id: 'my-1', commodity: 'Beans', hub: 'Mbale Hub', grams: 50_000, asking_price_per_kg: 3_000,
  status: 'active', expires_at: '2026-12-30T00:00:00Z', created_at: '2026-12-10T08:00:00Z',
  offer_id: null, offer_buyer: null, offer_grams: null, offer_price_per_kg: null, offer_net_ugx: null,
  offer_status: null, offer_message: null, offer_fee_ugx: null, offer_fee_payer: null, ...over,
})

const withOffer = (over: Partial<MyListing> = {}) => myListing({
  status: 'offer_pending', offer_id: 'off-1', offer_buyer: 'Sam Kato', offer_grams: 40_000,
  offer_price_per_kg: 2_900, offer_net_ugx: 116_000, offer_status: 'pending',
  offer_fee_ugx: 1_160, offer_fee_payer: 'buyer', ...over,
})

const myOffer = (over: Partial<MyOffer> = {}): MyOffer => ({
  offer_id: 'o-1', listing_id: 'lst-9', commodity: 'Maize', hub: 'Mbale Hub', seller_name: 'Aelle Okello',
  grams: 80_000, price_per_kg: 1_400, gross_ugx: 112_000, fee_ugx: 2_240, total_ugx: 114_240,
  status: 'pending', listing_status: 'offer_pending', message: null, created_at: '2026-12-11T08:00:00Z', fee_payer: 'buyer', ...over,
})

/** What the three list RPCs return now; changed between calls to prove the screen reloads. */
const market = { listings: [] as MarketListing[], mine: [] as MyListing[], offers: [] as MyOffer[] }
const lists: Record<string, () => unknown> = {
  list_marketplace: () => market.listings,
  get_my_listings: () => market.mine,
  get_my_offers: () => market.offers,
}

const holding = (over: Record<string, unknown> = {}) => ({
  hub_id: 'hub-1', commodity_id: 'com-1', grams: 500_000, available_grams: 300_000, ...over,
})

function stock(holdings: unknown[] = [holding()]) {
  sb.tables.holding_balances = { data: holdings, error: null }
  sb.tables.current_prices = { data: [{ commodity_id: 'com-1', name: 'Maize' }], error: null }
  sb.tables.hubs = { data: [{ id: 'hub-1', name: 'Mbale Hub' }], error: null }
  sb.tables.platform_settings = { data: { marketplace_fee_bps: 200 }, error: null }
}

/** Every rpc answers the list calls from `market`; `overrides` replace any action. */
function answer(overrides: Record<string, Result | (() => Promise<Result>)> = {}) {
  sb.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name in overrides) {
      const o = overrides[name]
      return typeof o === 'function' ? o() : o
    }
    return name in lists ? { data: lists[name](), error: null } : { data: null, error: null }
  })
}

const loads = () => sb.rpc.mock.calls.filter(([n]) => n === 'list_marketplace').length
const calls = (name: string) => sb.rpc.mock.calls.filter(([n]) => n === name)
const refuse = (message: string): Result => ({ data: null, error: { message } })

async function setup(init: Partial<typeof market> = {}) {
  Object.assign(market, { listings: [], mine: [], offers: [] }, init)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<MemoryRouter><Marketplace /></MemoryRouter>)
  await waitFor(() => expect(loads()).toBeGreaterThan(0))
  await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  return user
}

const dialog = () => screen.getByRole('dialog')
const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

beforeEach(() => {
  stock()
  answer()
})

describe('What is for sale', () => {
  it('lists other investors’ produce with the asking price, and leaves out the investor’s own', async () => {
    await setup({ listings: [listing(), listing({ listing_id: 'lst-2', is_mine: true, seller_name: 'Me', commodity: 'Sorghum' })] })
    expect(screen.getByText('100 kg of Maize at Mbale Hub')).toBeInTheDocument()
    expect(screen.getByText(/Aelle Okello asks UGX 1,500 per kg/)).toBeInTheDocument()
    expect(screen.queryByText(/Sorghum/)).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Make an offer' })).toHaveLength(1)
  })

  it('tells an investor who holds none of it at that hub why they cannot buy there yet', async () => {
    await setup({ listings: [listing({ commodity: 'Beans' }), listing({ listing_id: 'lst-2' })] })
    // The default holding is Maize at Mbale Hub, so only the Beans listing needs the explanation.
    expect(screen.getAllByText(/you need to hold some Beans at Mbale Hub/)).toHaveLength(1)
    expect(screen.queryByText(/you need to hold some Maize/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buy some from Luba' })).toHaveAttribute('href', '/market')
  })

  it('shows what Luba sells at when it is published, and that an offer is already in', async () => {
    await setup({ listings: [listing({ published_sell_ugx: 1_650, status: 'offer_pending' })] })
    expect(screen.getByText(/Luba sells at UGX 1,650/)).toBeInTheDocument()
    expect(screen.getByText('An offer is in')).toBeInTheDocument()
  })

  it('says so when nothing is listed', async () => {
    await setup()
    expect(screen.getByText(/Nothing is listed at the moment/)).toBeInTheDocument()
  })

  it('shows a failed load instead of an empty market', async () => {
    answer({ list_marketplace: refuse('permission denied') })
    Object.assign(market, { listings: [], mine: [], offers: [] })
    render(<MemoryRouter><Marketplace /></MemoryRouter>)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })
})

describe('Making an offer', () => {
  async function open(over: Partial<MarketListing> = {}) {
    const user = await setup({ listings: [listing(over)] })
    await user.click(screen.getByRole('button', { name: 'Make an offer' }))
    // The fee arrives asynchronously; wait for the preview to use it.
    await within(dialog()).findByText(/to Luba\./)
    return user
  }
  const kg = () => screen.getByLabelText('How much, in kg')
  const price = () => screen.getByLabelText('Your price per kg')
  const send = () => within(dialog()).getByRole('button', { name: /Send offer|Sending…/ })

  it('starts at the whole lot and the asking price', async () => {
    await open()
    expect(kg()).toHaveValue('100')
    expect(price()).toHaveValue('1500')
    expect(send()).toBeEnabled()
  })

  it('previews what leaves the wallet: the seller’s money plus Luba’s fee, shown separately', async () => {
    await open()
    // 100 kg × 1,500 = 150,000; 200 bps = 3,000.
    expect(within(dialog()).getByText(/You pay UGX 153,000: UGX 150,000 to the seller and UGX 3,000 to Luba\./)).toBeInTheDocument()
    expect(within(dialog()).getByText(/The money leaves your wallet when they accept/)).toBeInTheDocument()
  })

  it('follows the price and quantity as they change, rounding the way the database does', async () => {
    await open()
    fill(kg(), '12.5')
    fill(price(), '1,333')
    // 12,500 g × 1,333 = 16,662.5 → 16,663 to the nearest shilling; fee 200 bps = 333.26 → 333.
    expect(within(dialog()).getByText(/You pay UGX 16,996: UGX 16,663 to the seller and UGX 333 to Luba\./)).toBeInTheDocument()
  })

  it('does not guess the fee when it cannot be read', async () => {
    sb.tables.platform_settings = { data: null, error: { message: 'denied' } }
    const user = await setup({ listings: [listing()] })
    await user.click(screen.getByRole('button', { name: 'Make an offer' }))
    expect(await within(dialog()).findByText(/You pay UGX 150,000 to the seller, plus Luba's fee\./)).toBeInTheDocument()
  })

  it('refuses more than is listed', async () => {
    await open()
    fill(kg(), '100.001')
    expect(within(dialog()).getByText('That is 100 kg in total.')).toBeInTheDocument()
    expect(send()).toBeDisabled()
    fill(kg(), '100')
    expect(send()).toBeEnabled()
  })

  it.each([['0'], ['-1'], ['abc'], ['']])('refuses the quantity “%s”', async (typed) => {
    await open()
    fill(kg(), typed)
    expect(within(dialog()).getByText('Enter a quantity in kg.')).toBeInTheDocument()
    expect(send()).toBeDisabled()
  })

  it.each([['0'], ['-5'], ['abc'], ['']])('refuses the price “%s”', async (typed) => {
    await open()
    fill(price(), typed)
    expect(within(dialog()).getByText('Enter a price per kg.')).toBeInTheDocument()
    expect(send()).toBeDisabled()
  })

  it('sends whole grams and whole shillings, with the message trimmed', async () => {
    const user = await open()
    fill(kg(), '40')
    fill(price(), '1,400')
    fill(screen.getByLabelText('Message (optional)'), '  Can collect Friday  ')
    await user.click(send())

    await gone()
    expect(calls('make_listing_offer')).toEqual([['make_listing_offer', {
      _listing_id: 'lst-1', _grams: 40_000, _price_per_kg: 1_400, _message: 'Can collect Friday',
    }]])
  })

  it('sends a null message when none was written, and reloads the market', async () => {
    const user = await open()
    const before = loads()
    market.offers = [myOffer()]
    await user.click(send())

    await gone()
    expect(calls('make_listing_offer')[0][1]).toMatchObject({ _message: null })
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(await screen.findByText(/You pay/, { selector: 'p' })).toBeInTheDocument()
  })

  it('shows the database’s refusal, such as a price above the ask, and keeps the offer open to fix', async () => {
    answer({ make_listing_offer: refuse('Your price is above the asking price.') })
    const user = await open()
    const before = loads()
    await user.click(send())

    expect(await within(dialog()).findByText('Your price is above the asking price.')).toBeInTheDocument()
    expect(send()).toBeEnabled()
    expect(loads()).toBe(before)
  })

  it('locks while sending, so a second tap cannot send two offers', async () => {
    let finish: (v: Result) => void = () => {}
    answer({ make_listing_offer: () => new Promise((resolve) => { finish = resolve }) })
    const user = await open()
    await user.click(send())

    expect(send()).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(send())
    expect(calls('make_listing_offer')).toHaveLength(1)

    finish({ data: null, error: null })
    await gone()
  })

  it('sends nothing if the investor cancels', async () => {
    const user = await open()
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    await gone()
    expect(calls('make_listing_offer')).toHaveLength(0)
  })
})

describe('Answering an offer on the investor’s produce', () => {
  it('shows what the seller receives, with nothing taken off', async () => {
    await setup({ mine: [withOffer()] })
    expect(screen.getByText('Offers on your produce')).toBeInTheDocument()
    expect(screen.getByText(/Sam Kato offers UGX 2,900 per kg/)).toBeInTheDocument()
    expect(screen.getByText(/with no fee taken from you/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept UGX 116,000' })).toBeInTheDocument()
  })

  it('quotes the buyer’s message when there is one', async () => {
    await setup({ mine: [withOffer({ offer_message: 'Cash on collection' })] })
    expect(screen.getByText('“Cash on collection”')).toBeInTheDocument()
  })

  it('says, before the seller commits, that the money lands now, the buyer pays the fee, and it is final', async () => {
    const user = await setup({ mine: [withOffer()] })
    await user.click(screen.getByRole('button', { name: 'Accept UGX 116,000' }))
    expect(within(dialog()).getByText(/40 kg of Beans goes to Sam Kato/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/UGX 116,000/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/The buyer pays Luba's fee, not you\. This cannot be undone/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/takes the rest of that listing off the market/)).toBeInTheDocument()
  })

  it('sends accept_listing_offer for that offer, closes, and reloads to show the sale', async () => {
    const user = await setup({ mine: [withOffer()] })
    const before = loads()
    market.mine = []

    await user.click(screen.getByRole('button', { name: 'Accept UGX 116,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Accept and get paid' }))

    await gone()
    expect(calls('accept_listing_offer')).toEqual([['accept_listing_offer', { _offer_id: 'off-1' }]])
    expect(calls('reject_listing_offer')).toHaveLength(0)
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(screen.queryByText('Offers on your produce')).not.toBeInTheDocument()
  })

  it('keeps the dialog open and reloads nothing when the sale is refused', async () => {
    answer({ accept_listing_offer: refuse('The buyer’s wallet no longer covers this.') })
    const user = await setup({ mine: [withOffer()] })
    const before = loads()

    await user.click(screen.getByRole('button', { name: 'Accept UGX 116,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Accept and get paid' }))

    expect(await within(dialog()).findByText('The buyer’s wallet no longer covers this.')).toBeInTheDocument()
    expect(within(dialog()).getByRole('button', { name: 'Accept and get paid' })).toBeEnabled()
    expect(loads()).toBe(before)
    expect(screen.getByText('Offers on your produce')).toBeInTheDocument()
  })

  it('locks while sending, so a second tap cannot accept twice', async () => {
    let finish: (v: Result) => void = () => {}
    answer({ accept_listing_offer: () => new Promise((resolve) => { finish = resolve }) })
    const user = await setup({ mine: [withOffer()] })

    await user.click(screen.getByRole('button', { name: 'Accept UGX 116,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Accept and get paid' }))

    expect(within(dialog()).getByRole('button', { name: 'Working…' })).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: 'Back' })).toBeDisabled()
    await user.click(within(dialog()).getByRole('button', { name: 'Working…' }))
    expect(calls('accept_listing_offer')).toHaveLength(1)

    finish({ data: null, error: null })
    await gone()
  })

  it('declines with reject_listing_offer and no reason, and says nothing has moved', async () => {
    const user = await setup({ mine: [withOffer()] })
    await user.click(screen.getByRole('button', { name: 'Decline' }))
    expect(within(dialog()).getByText(/Nothing has moved/)).toBeInTheDocument()

    await user.click(within(dialog()).getByRole('button', { name: 'Decline' }))
    await gone()
    expect(calls('reject_listing_offer')).toEqual([['reject_listing_offer', { _offer_id: 'off-1', _reason: null }]])
    expect(calls('accept_listing_offer')).toHaveLength(0)
  })

  it('sends nothing when the seller goes back', async () => {
    const user = await setup({ mine: [withOffer()] })
    await user.click(screen.getByRole('button', { name: 'Accept UGX 116,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Back' }))
    await gone()
    expect(calls('accept_listing_offer')).toHaveLength(0)
  })
})

describe('Selling something', () => {
  const kg = () => screen.getByLabelText('How much, in kg')
  const price = () => screen.getByLabelText('Your asking price, per kg')
  const list = () => within(dialog()).getByRole('button', { name: /List it|Listing…/ })

  async function open() {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Sell something' }))
    return user
  }

  it('is not offered to someone who holds nothing available', async () => {
    stock([holding({ available_grams: 0 })])
    await setup()
    expect(screen.queryByRole('button', { name: 'Sell something' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Or sell back to Luba' })).toHaveAttribute('href', '/buyback')
  })

  it('says why there is nothing to sell, and where to buy some', async () => {
    stock([holding({ available_grams: 0 })])
    await setup()
    expect(screen.getByText(/once you have some available to sell/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buy from Luba' })).toHaveAttribute('href', '/market')
  })

  it('does not show that explanation to someone who can sell', async () => {
    await setup()
    expect(screen.queryByText(/once you have some available to sell/)).not.toBeInTheDocument()
  })

  it('offers only what is available, not what is already reserved', async () => {
    await open()
    expect(screen.getByText('You hold 300 kg')).toBeInTheDocument() // available 300,000 g, total 500,000 g
  })

  it('stays off until there is a quantity and a price', async () => {
    await open()
    expect(list()).toBeDisabled()
    fill(kg(), '50')
    expect(list()).toBeDisabled()
    fill(price(), '1,500')
    expect(list()).toBeEnabled()
  })

  it('refuses more than is available, and accepts exactly what is', async () => {
    await open()
    fill(kg(), '300.001')
    fill(price(), '1500')
    expect(screen.getByText('You hold 300 kg here.')).toBeInTheDocument()
    expect(list()).toBeDisabled()
    fill(kg(), '300')
    expect(list()).toBeEnabled()
  })

  it.each([['0'], ['-5'], ['abc']])('refuses the quantity %s', async (typed) => {
    await open()
    fill(kg(), typed)
    fill(price(), '1500')
    expect(screen.getByText('Enter a quantity in kg.')).toBeInTheDocument()
    expect(list()).toBeDisabled()
  })

  it('refuses a price of zero', async () => {
    await open()
    fill(kg(), '10')
    fill(price(), '0')
    expect(screen.getByText('Enter a price per kg.')).toBeInTheDocument()
    expect(list()).toBeDisabled()
  })

  it('shows the value of the lot, rounded down', async () => {
    await open()
    fill(kg(), '12.5')
    fill(price(), '1,333')
    expect(screen.getByText('That is UGX 16,662 for the lot')).toBeInTheDocument() // 16,662.5 floors
  })

  it('sends whole grams and shillings, with the listing’s default length left to the database', async () => {
    const user = await open()
    fill(kg(), '12.5')
    fill(price(), '1,500')
    fill(screen.getByLabelText('Note for buyers (optional)'), '  Dry, bagged  ')
    await user.click(list())

    await gone()
    expect(calls('create_listing')).toEqual([['create_listing', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _hub_id: 'hub-1', _commodity_id: 'com-1', _grams: 12_500, _asking_price_per_kg: 1_500,
      _note: 'Dry, bagged', _days: null,
    }]])
  })

  it('reuses one request id when the investor retries after a failure, so it cannot be listed twice', async () => {
    let attempts = 0
    answer({ create_listing: async () => (++attempts === 1 ? refuse('Connection lost') : { data: null, error: null }) })
    const user = await open()
    fill(kg(), '10')
    fill(price(), '1500')

    await user.click(list())
    expect(await within(dialog()).findByText('Connection lost')).toBeInTheDocument()
    await user.click(list())
    await gone()

    const [a, b] = calls('create_listing').map(([, args]) => (args as { _client_request_id: string })._client_request_id)
    expect(a).toBe(b)
  })

  it('locks while sending, so a second tap cannot list twice', async () => {
    let finish: (v: Result) => void = () => {}
    answer({ create_listing: () => new Promise((resolve) => { finish = resolve }) })
    const user = await open()
    fill(kg(), '10')
    fill(price(), '1500')
    await user.click(list())

    expect(list()).toBeDisabled()
    await user.click(list())
    expect(calls('create_listing')).toHaveLength(1)

    finish({ data: null, error: null })
    await gone()
  })

  it('tells the investor the produce is held, and still theirs, while listed', async () => {
    await open()
    expect(within(dialog()).getByText(/still yours until someone buys it/)).toBeInTheDocument()
  })
})

describe('The investor’s own listings and offers', () => {
  it('shows a held listing, and marks it when an offer has arrived', async () => {
    await setup({ mine: [myListing(), withOffer({ listing_id: 'my-2', commodity: 'Sorghum' })] })
    expect(screen.getByText('Your listings')).toBeInTheDocument()
    expect(screen.getByText('50 kg of Beans at UGX 3,000 per kg')).toBeInTheDocument()
    expect(screen.getByText('On the market')).toBeInTheDocument()
    expect(screen.getByText('Offer received')).toBeInTheDocument()
    expect(screen.getAllByText(/cannot be listed again or collected while it is for sale/)).toHaveLength(2)
  })

  it('does not show a sold or expired listing as held', async () => {
    await setup({ mine: [myListing({ status: 'sold' }), myListing({ listing_id: 'my-3', status: 'expired' })] })
    expect(screen.queryByText('Your listings')).not.toBeInTheDocument()
  })

  it('takes a listing down with cancel_listing and reloads the market, without reloading the page', async () => {
    const reload = vi.fn()
    vi.stubGlobal('location', { ...window.location, reload })
    const user = await setup({ mine: [myListing()] })
    const before = loads()
    market.mine = []
    await user.click(screen.getByRole('button', { name: 'Take it down' }))

    await waitFor(() => expect(calls('cancel_listing')).toEqual([['cancel_listing', { _listing_id: 'my-1' }]]))
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(screen.queryByText('Your listings')).not.toBeInTheDocument()
    expect(reload).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('shows the database’s refusal when a listing cannot be taken down, and keeps it listed', async () => {
    answer({ cancel_listing: refuse('That listing has been sold') })
    const user = await setup({ mine: [myListing()] })
    const before = loads()
    await user.click(screen.getByRole('button', { name: 'Take it down' }))

    expect(await screen.findByText('That listing has been sold')).toBeInTheDocument()
    expect(screen.getByText('50 kg of Beans at UGX 3,000 per kg')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Take it down' })).toBeEnabled()
    expect(loads()).toBe(before)
  })

  it('clears an earlier refusal when the next attempt is sent', async () => {
    answer({ cancel_listing: refuse('That listing has been sold') })
    const user = await setup({ mine: [myListing()] })
    await user.click(screen.getByRole('button', { name: 'Take it down' }))
    expect(await screen.findByText('That listing has been sold')).toBeInTheDocument()

    answer()
    await user.click(screen.getByRole('button', { name: 'Take it down' }))
    await waitFor(() => expect(screen.queryByText('That listing has been sold')).not.toBeInTheDocument())
  })

  it('locks the button while taking down, so a second tap cannot send it twice', async () => {
    let finish: (r: Result) => void = () => {}
    answer({ cancel_listing: () => new Promise<Result>((resolve) => { finish = resolve }) })
    const user = await setup({ mine: [myListing()] })
    await user.click(screen.getByRole('button', { name: 'Take it down' }))

    expect(screen.getByRole('button', { name: 'Taking it down…' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Taking it down…' }))
    expect(calls('cancel_listing')).toHaveLength(1)
    finish({ data: null, error: null })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Taking it down…' })).not.toBeInTheDocument())
  })

  it('shows offers the investor has made, with the total and Luba’s fee stated', async () => {
    await setup({ offers: [myOffer()] })
    expect(screen.getByText('Offers you have made')).toBeInTheDocument()
    expect(screen.getByText(/80 kg of Maize from Aelle Okello at UGX 1,400 per kg/)).toBeInTheDocument()
    expect(screen.getByText('UGX 114,240')).toBeInTheDocument()
    expect(screen.getByText(/of which UGX 2,240 is Luba's fee/)).toBeInTheDocument()
  })

  it('lets the buyer withdraw an offer, with withdraw_listing_offer, and reloads the market', async () => {
    const user = await setup({ offers: [myOffer()] })
    const before = loads()
    market.offers = []
    await user.click(screen.getByRole('button', { name: 'Withdraw offer' }))

    await waitFor(() => expect(calls('withdraw_listing_offer')).toEqual([['withdraw_listing_offer', { _offer_id: 'o-1' }]]))
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(screen.queryByText('Offers you have made')).not.toBeInTheDocument()
  })

  it('says that nothing leaves the wallet unless the seller accepts', async () => {
    await setup({ offers: [myOffer()] })
    expect(screen.getByText('Nothing leaves your wallet unless they accept.')).toBeInTheDocument()
  })

  it('shows the database’s refusal when an offer can no longer be withdrawn, and keeps the offer listed', async () => {
    answer({ withdraw_listing_offer: refuse('That offer is accepted') })
    const user = await setup({ offers: [myOffer()] })
    await user.click(screen.getByRole('button', { name: 'Withdraw offer' }))

    expect(await screen.findByText('That offer is accepted')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Withdraw offer' })).toBeEnabled()
  })

  it('locks the button while withdrawing, so a second tap cannot send it twice', async () => {
    let finish: (r: Result) => void = () => {}
    answer({ withdraw_listing_offer: () => new Promise<Result>((resolve) => { finish = resolve }) })
    const user = await setup({ offers: [myOffer()] })
    await user.click(screen.getByRole('button', { name: 'Withdraw offer' }))

    expect(screen.getByRole('button', { name: 'Withdrawing…' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Withdrawing…' }))
    expect(calls('withdraw_listing_offer')).toHaveLength(1)
    finish({ data: null, error: null })
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Withdrawing…' })).not.toBeInTheDocument())
  })

  it('shows a listing once even when two offers have come in on it', async () => {
    await setup({ mine: [withOffer(), withOffer({ offer_id: 'off-2', offer_buyer: 'Jane Auma' })] })
    expect(screen.getAllByText('50 kg of Beans at UGX 3,000 per kg')).toHaveLength(1)
    expect(screen.getAllByText('Accept UGX 116,000')).toHaveLength(2)
  })

  it('leaves out the fee clause when there is no fee, and hides offers that are no longer pending', async () => {
    await setup({ offers: [myOffer({ fee_ugx: 0, total_ugx: 112_000 }), myOffer({ offer_id: 'o-2', status: 'rejected' })] })
    expect(screen.queryByText(/Luba's fee/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/Waiting on them/)).toHaveLength(1)
  })

  describe('when Luba has the seller pay the fee', () => {
    it('shows the seller what is taken out before they accept', async () => {
      const user = await setup({ mine: [withOffer({ offer_fee_payer: 'seller', offer_fee_ugx: 1_160, offer_net_ugx: 114_840 })] })
      expect(screen.getByText(/after Luba's fee of UGX 1,160/)).toBeInTheDocument()
      expect(screen.queryByText(/with no fee taken from you/)).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Accept UGX 114,840' }))
      expect(within(dialog()).getByText(/Luba's fee of UGX 1,160 is already taken out of that/)).toBeInTheDocument()
      expect(within(dialog()).queryByText(/The buyer pays Luba's fee/)).not.toBeInTheDocument()
    })

    it('tells the buyer the fee is not theirs', async () => {
      await setup({ offers: [myOffer({ fee_payer: 'seller', fee_ugx: 1_120, total_ugx: 112_000 })] })
      expect(screen.getByText(/comes out of the seller's side, not yours/)).toBeInTheDocument()
      expect(screen.queryByText(/of which/)).not.toBeInTheDocument()
    })
  })
})
