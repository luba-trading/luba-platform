import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data?: unknown; error: { message: string } | null }

const sb = vi.hoisted(() => ({ rpc: vi.fn(), tables: {} as Record<string, Result> }))

function query(table: string) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const m of ['select', 'eq', 'order']) chain[m] = self
  chain.then = (resolve: (r: Result) => unknown) => resolve(sb.tables[table] ?? { data: [], error: null })
  return chain
}
vi.mock('../lib/supabase', () => ({ supabase: { rpc: sb.rpc, from: (t: string) => query(t) } }))

const { default: BulkOffers } = await import('./BulkOffers')

type Status = 'pending' | 'under_review' | 'negotiating' | 'buyer_agreed' | 'accepted' | 'rejected' | 'cancelled' | 'fulfilled'

const offer = (over: Record<string, unknown> = {}) => ({
  id: 'off-1', created_at: '2026-12-10T08:00:00Z', status: 'pending' as Status, commodity_name: 'Maize', hub_name: 'Mbale Hub',
  quantity_grams: 5_000_000, offered_price_per_kg_ugx: 1_400, notes: null, admin_note: null,
  negotiated_quantity_grams: null, negotiated_price_per_kg_ugx: null, negotiation_note: null, fulfilment_reference: null, ...over,
})

const message = (over: Record<string, unknown> = {}) => ({
  id: 'm-1', actor_name: 'Luba Ops', actor_role: 'admin', message_type: 'message', body: 'Can you do 1,450?',
  quantity_grams: null, price_per_kg_ugx: null, created_at: '2026-12-11T08:00:00Z', ...over,
})

const state = { offers: [] as ReturnType<typeof offer>[], messages: [] as ReturnType<typeof message>[] }
const lists: Record<string, () => unknown> = {
  get_my_bulk_offers: () => state.offers,
  list_bulk_offer_messages: () => state.messages,
}

function answer(overrides: Record<string, Result | (() => Promise<Result>)> = {}) {
  sb.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name in overrides) {
      const o = overrides[name]
      return typeof o === 'function' ? o() : o
    }
    return name in lists ? { data: lists[name](), error: null } : { data: null, error: null }
  })
}

const loads = () => sb.rpc.mock.calls.filter(([n]) => n === 'get_my_bulk_offers').length
const calls = (name: string) => sb.rpc.mock.calls.filter(([n]) => n === name)
const refuse = (message: string): Result => ({ data: null, error: { message } })

async function setup(offers: ReturnType<typeof offer>[] = [], messages: ReturnType<typeof message>[] = []) {
  state.offers = offers
  state.messages = messages
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<BulkOffers />)
  await waitFor(() => expect(loads()).toBeGreaterThan(0))
  await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  return user
}

const dialog = () => screen.getByRole('dialog')
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
const fill = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  sb.tables = {
    commodities: { data: [{ id: 'com-1', name: 'Maize' }, { id: 'com-2', name: 'Beans' }], error: null },
    hubs: { data: [{ id: 'hub-1', name: 'Mbale Hub' }], error: null },
  }
  answer()
})

afterEach(() => { vi.unstubAllGlobals() })

describe('The list', () => {
  it('says so when there are no offers', async () => {
    await setup()
    expect(screen.getByText(/No offers yet/)).toBeInTheDocument()
  })

  it('shows a failed load instead of an empty list', async () => {
    answer({ get_my_bulk_offers: refuse('Only bulk buyers can see offers') })
    render(<BulkOffers />)
    expect(await screen.findByText('Only bulk buyers can see offers')).toBeInTheDocument()
  })

  it('shows an offer with its commodity, hub, quantity, price and status', async () => {
    await setup([offer()])
    const row = screen.getByRole('row', { name: /Maize/ })
    expect(within(row).getByText('Mbale Hub')).toBeInTheDocument()
    expect(within(row).getByText('5,000 kg')).toBeInTheDocument()
    expect(within(row).getByText('UGX 1,400')).toBeInTheDocument()
    expect(within(row).getByText('pending')).toBeInTheDocument()
  })

  it('says “Any” for an offer with no preferred hub', async () => {
    await setup([offer({ hub_name: null })])
    expect(screen.getByText('Any')).toBeInTheDocument()
  })

  it('shows negotiated terms, starred, in place of the original ones', async () => {
    await setup([offer({ status: 'negotiating', negotiated_quantity_grams: 4_000_000, negotiated_price_per_kg_ugx: 1_450 })])
    const row = screen.getByRole('row', { name: /Maize/ })
    expect(within(row).getByText('4,000 kg')).toBeInTheDocument()
    expect(within(row).getByText('UGX 1,450 *')).toBeInTheDocument()
  })

  it('shows the admin note, else the buyer’s own note, else a dash', async () => {
    await setup([
      offer({ id: 'a', admin_note: 'Looks good', notes: 'ignored' }),
      offer({ id: 'b', commodity_name: 'Beans', notes: 'Need by January' }),
      offer({ id: 'c', commodity_name: 'Sorghum' }),
    ])
    expect(within(screen.getByRole('row', { name: /Maize/ })).getByText('Looks good')).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Beans/ })).getByText('Need by January')).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: /Sorghum/ })).getByText('—')).toBeInTheDocument()
  })

  it.each<[Status, boolean]>([
    ['pending', true], ['under_review', true], ['negotiating', true], ['buyer_agreed', true],
    ['accepted', false], ['rejected', false], ['cancelled', false], ['fulfilled', false],
  ])('offers a cancel button for a %s offer: %s', async (status, cancellable) => {
    await setup([offer({ status })])
    expect(screen.queryByRole('button', { name: 'Cancel' }) !== null).toBe(cancellable)
  })
})

describe('Cancelling an offer', () => {
  it('asks first, and does nothing if the buyer says no', async () => {
    vi.stubGlobal('confirm', vi.fn(() => false))
    const user = await setup([offer()])
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(confirm).toHaveBeenCalledWith('Cancel this offer?')
    expect(calls('cancel_bulk_offer')).toHaveLength(0)
  })

  it('cancels that offer by id and reloads', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    const user = await setup([offer({ id: 'off-1' }), offer({ id: 'off-2', commodity_name: 'Beans' })])
    const before = loads()
    await user.click(within(screen.getByRole('row', { name: /Beans/ })).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(calls('cancel_bulk_offer')).toEqual([['cancel_bulk_offer', { _offer_id: 'off-2' }]])
  })

  it('shows the refusal and does not reload', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true))
    answer({ cancel_bulk_offer: refuse('This offer has already been fulfilled.') })
    const user = await setup([offer()])
    const before = loads()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('This offer has already been fulfilled.')).toBeInTheDocument()
    expect(loads()).toBe(before)
  })
})

describe('Submitting an offer', () => {
  async function open() {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'New offer' }))
    return user
  }
  const submit = () => within(dialog()).getByRole('button', { name: /Submit offer|Submitting…/ })
  const chooseCommodity = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
    await user.click(screen.getByLabelText(/^Commodity/))
    await user.click(await screen.findByRole('option', { name }))
  }

  it('says plainly that submitting moves no money or stock', async () => {
    await open()
    expect(within(dialog()).getByText(/does not move money or stock/)).toBeInTheDocument()
  })

  it('needs a commodity, a quantity above zero and a price above zero', async () => {
    const user = await open()
    expect(submit()).toBeDisabled()
    await chooseCommodity(user, 'Maize')
    expect(submit()).toBeDisabled()
    fill(/^Quantity/, '5000')
    expect(submit()).toBeDisabled()
    fill(/^Offer price/, '1400')
    expect(submit()).toBeEnabled()
  })

  it.each([['0'], ['-5']])('refuses a quantity of %s', async (typed) => {
    const user = await open()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, typed)
    fill(/^Offer price/, '1400')
    expect(submit()).toBeDisabled()
  })

  it.each([['0'], ['-5']])('refuses a price of %s', async (typed) => {
    const user = await open()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, '5000')
    fill(/^Offer price/, typed)
    expect(submit()).toBeDisabled()
  })

  it('sends whole grams and shillings, with no hub and no notes when none were chosen', async () => {
    const user = await open()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, '5000.5')
    fill(/^Offer price/, '1400.4')
    await user.click(submit())

    await gone()
    expect(calls('submit_bulk_offer')).toEqual([['submit_bulk_offer', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _commodity_id: 'com-1', _hub_id: null, _quantity_grams: 5_000_500, _offered_price_per_kg_ugx: 1_400,
      _notes: null,
    }]])
  })

  it('sends the preferred hub and notes when given', async () => {
    const user = await open()
    await chooseCommodity(user, 'Beans')
    await user.click(screen.getByLabelText('Preferred hub (optional)'))
    await user.click(await screen.findByRole('option', { name: 'Mbale Hub' }))
    fill(/^Quantity/, '2000')
    fill(/^Offer price/, '3000')
    fill('Notes (optional)', 'Need it by January')
    await user.click(submit())

    await gone()
    expect(calls('submit_bulk_offer')[0][1]).toMatchObject({
      _commodity_id: 'com-2', _hub_id: 'hub-1', _notes: 'Need it by January',
    })
  })

  it('reloads the list after submitting, and the next new offer starts blank', async () => {
    const user = await open()
    const before = loads()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, '5000')
    fill(/^Offer price/, '1400')
    state.offers = [offer()]
    await user.click(submit())

    await gone()
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(await screen.findByRole('row', { name: /Maize/ })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'New offer' }))
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue(null)
    expect(submit()).toBeDisabled()
  })

  it('shows the database’s refusal, keeps what was typed, and does not reload', async () => {
    answer({ submit_bulk_offer: refuse('Only bulk buyers can submit offers') })
    const user = await open()
    const before = loads()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, '5000')
    fill(/^Offer price/, '1400')
    await user.click(submit())

    expect(await screen.findByText('Only bulk buyers can submit offers')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Quantity/)).toHaveValue(5000)
    expect(loads()).toBe(before)
  })

  it('locks while sending, so a second tap cannot submit twice', async () => {
    let finish: (v: Result) => void = () => {}
    answer({ submit_bulk_offer: () => new Promise((resolve) => { finish = resolve }) })
    const user = await open()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, '5000')
    fill(/^Offer price/, '1400')
    await user.click(submit())

    expect(submit()).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(submit())
    expect(calls('submit_bulk_offer')).toHaveLength(1)

    finish({ data: null, error: null })
    await gone()
  })

  // KNOWN GAP. `submit` makes a new request id on every call, unlike the other money dialogs, which
  // make one per form. If a send reaches the database but the reply is lost, the buyer's retry has a
  // different id, so the database cannot recognise it and records a second offer. `it.fails` passes
  // while that is so and starts failing once the id is kept per form; then make this an ordinary `it`.
  it.fails('reuses one request id when the buyer retries after a failure, so it cannot be recorded twice', async () => {
    let attempts = 0
    answer({ submit_bulk_offer: async () => (++attempts === 1 ? refuse('Connection lost') : { data: null, error: null }) })
    const user = await open()
    await chooseCommodity(user, 'Maize')
    fill(/^Quantity/, '5000')
    fill(/^Offer price/, '1400')

    await user.click(submit())
    expect(await screen.findByText('Connection lost')).toBeInTheDocument()
    await user.click(submit())
    await gone()

    const [a, b] = calls('submit_bulk_offer').map(([, args]) => (args as { _client_request_id: string })._client_request_id)
    expect(a).toBe(b)
  })
})

describe('An offer’s thread', () => {
  const openThread = async (user: ReturnType<typeof userEvent.setup>) =>
    user.click(screen.getByRole('button', { name: 'View' }))

  it('shows the original terms, the negotiated terms and both notes', async () => {
    const user = await setup([offer({
      status: 'negotiating', negotiated_quantity_grams: 4_000_000, negotiated_price_per_kg_ugx: 1_450,
      admin_note: 'We can supply 4 t', negotiation_note: 'Price depends on delivery month',
    })])
    await openThread(user)
    expect(within(dialog()).getByText(/5,000 kg @ UGX 1,400\/kg/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/Negotiated: 4,000 kg @ UGX 1,450\/kg/)).toBeInTheDocument()
    expect(within(dialog()).getByText('Admin note: We can supply 4 t')).toBeInTheDocument()
    expect(within(dialog()).getByText('Negotiation note: Price depends on delivery month')).toBeInTheDocument()
  })

  it('says when there are no messages, and lists them when there are, counters with their terms', async () => {
    const user = await setup([offer()], [])
    await openThread(user)
    expect(await within(dialog()).findByText('No messages yet.')).toBeInTheDocument()
    await user.click(within(dialog()).getByRole('button', { name: 'Close' }))
    await gone()

    state.messages = [
      message(),
      message({ id: 'm-2', actor_name: 'Chris', actor_role: 'buyer', message_type: 'counter', body: 'Best I can do', quantity_grams: 4_500_000, price_per_kg_ugx: 1_425 }),
    ]
    await openThread(user)
    expect(await within(dialog()).findByText('Can you do 1,450?')).toBeInTheDocument()
    expect(within(dialog()).getByText('Chris (buyer) · counter')).toBeInTheDocument()
    expect(within(dialog()).getByText('4,500 kg @ UGX 1,425/kg')).toBeInTheDocument()
  })

  it('asks for the messages of that offer', async () => {
    const user = await setup([offer({ id: 'off-9' })])
    await openThread(user)
    await waitFor(() => expect(calls('list_bulk_offer_messages')).toEqual([['list_bulk_offer_messages', { _offer_id: 'off-9' }]]))
  })

  it.each<[Status, boolean]>([
    ['pending', true], ['negotiating', true], ['accepted', true], ['rejected', false], ['cancelled', false], ['fulfilled', false],
  ])('lets the buyer write on a %s offer: %s', async (status, canWrite) => {
    const user = await setup([offer({ status })])
    await openThread(user)
    expect(screen.queryByLabelText('Message to Luba') !== null).toBe(canWrite)
  })

  it('sends a trimmed message, clears the box and shows the updated thread', async () => {
    const user = await setup([offer({ id: 'off-1' })])
    await openThread(user)
    const send = () => within(dialog()).getByRole('button', { name: 'Send' })
    expect(send()).toBeDisabled()
    fill('Message to Luba', '   ')
    expect(send()).toBeDisabled()

    fill('Message to Luba', '  Agreed on delivery  ')
    state.messages = [message({ id: 'm-9', actor_name: 'Chris', actor_role: 'buyer', body: 'Agreed on delivery' })]
    await user.click(send())

    await waitFor(() => expect(calls('post_bulk_offer_message')).toEqual([['post_bulk_offer_message', { _offer_id: 'off-1', _body: 'Agreed on delivery' }]]))
    expect(await within(dialog()).findByText('Chris (buyer)')).toBeInTheDocument()
    expect(screen.getByLabelText('Message to Luba')).toHaveValue('')
  })

  it('shows the refusal and keeps the message so it can be sent again', async () => {
    answer({ post_bulk_offer_message: refuse('This offer is closed.') })
    const user = await setup([offer()])
    await openThread(user)
    fill('Message to Luba', 'Hello')
    await user.click(within(dialog()).getByRole('button', { name: 'Send' }))
    expect(await screen.findByText('This offer is closed.')).toBeInTheDocument()
    expect(screen.getByLabelText('Message to Luba')).toHaveValue('Hello')
  })
})

describe('Accepting Luba’s terms', () => {
  const terms = { negotiated_quantity_grams: 4_000_000, negotiated_price_per_kg_ugx: 1_450 }
  const accept = () => screen.queryByRole('button', { name: 'Accept these terms' })
  const open = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'View' }))

  it.each<[Status, boolean]>([
    ['negotiating', true], ['under_review', true],
    ['pending', false], ['buyer_agreed', false], ['accepted', false], ['rejected', false], ['fulfilled', false],
  ])('is offered on a %s offer with negotiated terms: %s', async (status, offered) => {
    const user = await setup([offer({ status, ...terms })])
    await open(user)
    expect(accept() !== null).toBe(offered)
  })

  it('is not offered when no terms have been proposed', async () => {
    const user = await setup([offer({ status: 'negotiating' })])
    await open(user)
    expect(accept()).not.toBeInTheDocument()
  })

  it('accepts that offer, shows it as agreed straight away, and reloads the list', async () => {
    const user = await setup([offer({ id: 'off-1', status: 'negotiating', ...terms })])
    const before = loads()
    state.offers = [offer({ id: 'off-1', status: 'buyer_agreed', ...terms })]
    await open(user)
    await user.click(accept()!)

    await waitFor(() => expect(calls('accept_bulk_offer_terms')).toEqual([['accept_bulk_offer_terms', { _offer_id: 'off-1' }]]))
    await waitFor(() => expect(within(dialog()).getByText('buyer agreed')).toBeInTheDocument())
    expect(accept()).not.toBeInTheDocument() // cannot be accepted twice
    await waitFor(() => expect(loads()).toBe(before + 1))
  })

  it('shows the refusal, leaves the offer as it was, and can be tried again', async () => {
    answer({ accept_bulk_offer_terms: refuse('Luba has changed the terms.') })
    const user = await setup([offer({ status: 'negotiating', ...terms })])
    const before = loads()
    await open(user)
    await user.click(accept()!)

    expect(await screen.findByText('Luba has changed the terms.')).toBeInTheDocument()
    expect(within(dialog()).getByText('negotiating')).toBeInTheDocument()
    expect(accept()).toBeEnabled()
    expect(loads()).toBe(before)
  })
})
