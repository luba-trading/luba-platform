import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MyBuyback } from '../lib/types'

type Result = { data?: unknown; error: { message: string } | null }

const sb = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, Result>,
}))

/** A query builder that can be chained any way the screen likes and awaited at any point. */
function query(table: string) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const m of ['select', 'eq', 'gt', 'order']) chain[m] = self
  chain.then = (resolve: (r: Result) => unknown) => resolve(sb.tables[table] ?? { data: [], error: null })
  return chain
}
vi.mock('../lib/supabase', () => ({ supabase: { rpc: sb.rpc, from: (t: string) => query(t) } }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'inv-1' } } }) }))

const { default: Buyback } = await import('./Buyback')

const row = (over: Partial<MyBuyback> = {}): MyBuyback => ({
  request_id: 'req-1', commodity: 'Maize', hub: 'Mbale Hub',
  requested_grams: 100_000, asking_price_per_kg: 1_500, request_status: 'quoted', requested_at: '2026-12-10T08:00:00Z',
  match_id: 'match-1', match_grams: 80_000, price_per_kg: 1_400, gross_ugx: 112_000, fee_ugx: 2_000, net_ugx: 110_000,
  funded: true, due_at: '2026-12-20T00:00:00Z', match_status: 'reserved', ...over,
})

/** What `get_my_buybacks` returns now; changed between calls to prove the screen reloads. */
const mine = { rows: [] as MyBuyback[] }

const holding = (over: Record<string, unknown> = {}) => ({
  hub_id: 'hub-1', commodity_id: 'com-1', grams: 500_000, available_grams: 300_000, ...over,
})

function stockedMarket(holdings = [holding()]) {
  sb.tables.holding_balances = { data: holdings, error: null }
  sb.tables.current_prices = { data: [{ commodity_id: 'com-1', name: 'Maize' }], error: null }
  sb.tables.hubs = { data: [{ id: 'hub-1', name: 'Mbale Hub' }], error: null }
}

const mineCalls = () => sb.rpc.mock.calls.filter(([name]) => name === 'get_my_buybacks').length
const actionCalls = (name: string) => sb.rpc.mock.calls.filter(([n]) => n === name)

async function setup(rows: MyBuyback[] = []) {
  mine.rows = rows
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<MemoryRouter><Buyback /></MemoryRouter>)
  await waitFor(() => expect(mineCalls()).toBeGreaterThan(0))
  await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  return user
}

const dialog = () => screen.getByRole('dialog')

beforeEach(() => {
  sb.rpc.mockReset().mockImplementation(async (name: string) =>
    name === 'get_my_buybacks' ? { data: mine.rows, error: null } : { data: null, error: null })
  sb.tables = {}
  stockedMarket()
})

describe('Offers waiting on the investor', () => {
  it('shows what will reach the wallet, after the fee, for an offer Luba can pay now', async () => {
    await setup([row()])
    expect(screen.getByText('Offers waiting on you')).toBeInTheDocument()
    expect(screen.getByText('Money is there now')).toBeInTheDocument()
    expect(screen.getByText(/UGX 112,000 for the produce, less a UGX 2,000 fee/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Accept UGX 110,000' })).toBeInTheDocument()
  })

  it('does not mention a fee when there is none', async () => {
    await setup([row({ fee_ugx: 0, gross_ugx: 110_000 })])
    expect(screen.queryByText(/less a/)).not.toBeInTheDocument()
  })

  it('says plainly that a conditional offer pays nothing today', async () => {
    await setup([row({ funded: false })])
    expect(screen.getByText(/Luba pays by/)).toBeInTheDocument()
    expect(screen.queryByText('Money is there now')).not.toBeInTheDocument()
    expect(screen.getByText(/Accepting does not pay you today/)).toBeInTheDocument()
  })

  it('does not treat an offer as agreed until the investor has accepted it', async () => {
    await setup([row()]) // request_status 'quoted'
    expect(screen.queryByText('Agreed, waiting for Luba to pay')).not.toBeInTheDocument()
  })
})

describe('Accepting an offer', () => {
  it('pays out immediately for a funded offer, and says so before the investor commits', async () => {
    const user = await setup([row()])
    await user.click(screen.getByRole('button', { name: 'Accept UGX 110,000' }))
    expect(within(dialog()).getByText(/UGX 110,000 goes into your wallet as soon as you accept/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/final price and it cannot be changed/)).toBeInTheDocument()
  })

  it('warns that nothing is paid today when the offer is conditional', async () => {
    const user = await setup([row({ funded: false })])
    await user.click(screen.getByRole('button', { name: 'Accept UGX 110,000' }))
    expect(within(dialog()).getByText(/Luba is not paying today/)).toBeInTheDocument()
    expect(within(dialog()).queryByText(/goes into your wallet/)).not.toBeInTheDocument()
  })

  it('sends accept_buyback for that match, closes, and reloads so the screen shows the result', async () => {
    const user = await setup([row()])
    const before = mineCalls()
    mine.rows = [row({ request_status: 'completed', match_status: 'settled' })]

    await user.click(screen.getByRole('button', { name: 'Accept UGX 110,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Accept' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(actionCalls('accept_buyback')).toEqual([['accept_buyback', { _match_id: 'match-1' }]])
    await waitFor(() => expect(mineCalls()).toBe(before + 1))
    expect(await screen.findByText('Luba bought it for UGX 110,000 — the money is in your wallet.')).toBeInTheDocument()
    expect(screen.queryByText('Offers waiting on you')).not.toBeInTheDocument()
  })

  it('keeps the dialog open and the offer in place when the database refuses', async () => {
    sb.rpc.mockImplementation(async (name: string) =>
      name === 'accept_buyback' ? { data: null, error: { message: 'Luba no longer has the funds for this.' } }
        : { data: mine.rows, error: null })
    const user = await setup([row()])
    const before = mineCalls()

    await user.click(screen.getByRole('button', { name: 'Accept UGX 110,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Accept' }))

    expect(await within(dialog()).findByText('Luba no longer has the funds for this.')).toBeInTheDocument()
    expect(within(dialog()).getByRole('button', { name: 'Accept' })).toBeEnabled() // they can try again
    expect(mineCalls()).toBe(before) // nothing changed, so nothing reloaded
    expect(screen.getByText('Offers waiting on you')).toBeInTheDocument()
  })

  it('locks while sending, so a second tap cannot accept twice', async () => {
    let finish: (v: Result) => void = () => {}
    sb.rpc.mockImplementation((name: string) =>
      name === 'accept_buyback' ? new Promise((resolve) => { finish = resolve }) : Promise.resolve({ data: mine.rows, error: null }))
    const user = await setup([row()])

    await user.click(screen.getByRole('button', { name: 'Accept UGX 110,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Accept' }))

    expect(within(dialog()).getByRole('button', { name: 'Accepting…' })).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: 'Not yet' })).toBeDisabled()
    await user.click(within(dialog()).getByRole('button', { name: 'Accepting…' }))
    expect(actionCalls('accept_buyback')).toHaveLength(1)

    finish({ data: null, error: null })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('sends nothing if the investor backs out', async () => {
    const user = await setup([row()])
    await user.click(screen.getByRole('button', { name: 'Accept UGX 110,000' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Not yet' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(actionCalls('accept_buyback')).toHaveLength(0)
  })
})

describe('Declining an offer', () => {
  it('sends decline_buyback with no reason and tells the investor the produce is theirs again', async () => {
    const user = await setup([row()])
    await user.click(screen.getByRole('button', { name: 'Decline' }))
    expect(within(dialog()).getByText(/becomes available to you again straight\s+away/)).toBeInTheDocument()

    mine.rows = []
    await user.click(within(dialog()).getByRole('button', { name: 'Decline' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(actionCalls('decline_buyback')).toEqual([['decline_buyback', { _match_id: 'match-1', _reason: null }]])
  })

  it('shows the refusal and keeps the dialog open', async () => {
    sb.rpc.mockImplementation(async (name: string) =>
      name === 'decline_buyback' ? { data: null, error: { message: 'This offer has already expired.' } }
        : { data: mine.rows, error: null })
    const user = await setup([row()])
    await user.click(screen.getByRole('button', { name: 'Decline' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Decline' }))
    expect(await within(dialog()).findByText('This offer has already expired.')).toBeInTheDocument()
  })
})

describe('Asking Luba to buy', () => {
  const kg = () => screen.getByLabelText('How much, in kg')
  const price = () => screen.getByLabelText('Your asking price, per kg')
  const send = () => within(dialog()).getByRole('button', { name: /Send request|Sending…/ })
  const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })

  async function open() {
    const user = await setup()
    await user.click(screen.getByRole('button', { name: 'Ask Luba to buy' }))
    return user
  }

  it('offers only what is available, not what is already reserved for a collection', async () => {
    await open()
    expect(screen.getByText('You hold 300 kg')).toBeInTheDocument() // available_grams 300,000, not grams 500,000
  })

  it('leaves out stock that is entirely reserved', async () => {
    stockedMarket([holding({ available_grams: 0 })])
    await setup()
    expect(screen.queryByRole('button', { name: 'Ask Luba to buy' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to the market' })).toHaveAttribute('href', '/market')
  })

  it('stays off until there is a quantity and a price', async () => {
    await open()
    expect(send()).toBeDisabled()
    fill(kg(), '50')
    expect(send()).toBeDisabled()
    fill(price(), '1,500')
    expect(send()).toBeEnabled()
  })

  it('refuses more than the investor can sell, and says how much they hold', async () => {
    await open()
    fill(kg(), '300.001')
    fill(price(), '1500')
    expect(screen.getByText('You hold 300 kg here.')).toBeInTheDocument()
    expect(send()).toBeDisabled()

    fill(kg(), '300') // exactly what is available is fine
    expect(send()).toBeEnabled()
  })

  it.each([['0'], ['-5'], ['abc']])('refuses the quantity %s', async (typed) => {
    await open()
    fill(kg(), typed)
    fill(price(), '1500')
    expect(screen.getByText('Enter a quantity in kg.')).toBeInTheDocument()
    expect(send()).toBeDisabled()
  })

  it('refuses a price of zero', async () => {
    await open()
    fill(kg(), '10')
    fill(price(), '0')
    expect(screen.getByText('Enter a price per kg in shillings.')).toBeInTheDocument()
    expect(send()).toBeDisabled()
  })

  it('shows the total the investor is asking for', async () => {
    await open()
    fill(kg(), '12.5')
    fill(price(), '1,500')
    expect(screen.getByText('That is UGX 18,750 in total')).toBeInTheDocument()
  })

  it('sends whole grams and whole shillings with the chosen arrangement', async () => {
    const user = await open()
    fill(kg(), '12.5')
    fill(price(), '1,500')
    fill(screen.getByLabelText('Anything Luba should know (optional)'), '  Need it before school fees  ')
    await user.click(send())

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(actionCalls('request_buyback')).toEqual([['request_buyback', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _hub_id: 'hub-1', _commodity_id: 'com-1', _grams: 12_500, _asking_price_per_kg: 1_500,
      _wants: 'funded', _note: 'Need it before school fees',
    }]])
  })

  it('sends a null note when none was written', async () => {
    const user = await open()
    fill(kg(), '10')
    fill(price(), '1500')
    await user.click(send())
    await waitFor(() => expect(actionCalls('request_buyback')).toHaveLength(1))
    expect(actionCalls('request_buyback')[0][1]).toMatchObject({ _note: null })
  })

  it('reuses one request id when the investor retries after a failure, so it cannot be recorded twice', async () => {
    sb.rpc.mockImplementation(async (name: string) => {
      if (name === 'get_my_buybacks') return { data: mine.rows, error: null }
      return actionCalls('request_buyback').length === 1
        ? { data: null, error: { message: 'Connection lost' } }
        : { data: null, error: null }
    })
    const user = await open()
    fill(kg(), '10')
    fill(price(), '1500')

    await user.click(send())
    expect(await within(dialog()).findByText('Connection lost')).toBeInTheDocument()
    await user.click(send())
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    const [first, second] = actionCalls('request_buyback').map(([, args]) => (args as { _client_request_id: string })._client_request_id)
    expect(first).toBe(second)
  })

  it('locks while sending, so a second tap cannot send twice', async () => {
    let finish: (v: Result) => void = () => {}
    sb.rpc.mockImplementation((name: string) =>
      name === 'request_buyback' ? new Promise((resolve) => { finish = resolve }) : Promise.resolve({ data: mine.rows, error: null }))
    const user = await open()
    fill(kg(), '10')
    fill(price(), '1500')
    await user.click(send())

    expect(send()).toBeDisabled()
    await user.click(send())
    expect(actionCalls('request_buyback')).toHaveLength(1)

    finish({ data: null, error: null })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('says what each arrangement means', async () => {
    const user = await open()
    expect(screen.getByText(/Luba pays the moment you accept, if it can afford to/)).toBeInTheDocument()
    await user.click(screen.getByLabelText('When do you need the money?'))
    await user.click(await screen.findByRole('option', { name: 'I can wait for a date' }))
    expect(screen.getByText(/If it misses the date, the produce comes back to you/)).toBeInTheDocument()
  })
})

describe('Requests in progress and history', () => {
  it('says an agreed conditional arrangement is a deadline, not a debt', async () => {
    await setup([row({ request_status: 'matched', funded: false })])
    expect(screen.getByText('Agreed, waiting for Luba to pay')).toBeInTheDocument()
    expect(screen.getByText(/this is a deadline, not a debt/)).toBeInTheDocument()
  })

  it('shows a request Luba has not answered, and that the produce stays reserved', async () => {
    await setup([row({ request_status: 'open', match_id: null, match_grams: null, match_status: null })])
    expect(screen.getByRole('heading', { name: 'Waiting for Luba' })).toBeInTheDocument()
    expect(screen.getByText(/Your produce stays yours and stays reserved/)).toBeInTheDocument()
  })

  it('totals the produce set aside for buy-backs in progress', async () => {
    await setup([row(), row({ request_id: 'req-2', match_id: 'match-2', match_grams: 20_000 })])
    expect(screen.getByText(/100 kg is set aside for buy-backs in progress/)).toBeInTheDocument()
  })

  it.each([
    ['an expired match', { request_status: 'expired' as const, match_status: 'expired' as const },
      'The deadline passed without payment, so the produce came back to you.'],
    ['a declined offer', { request_status: 'withdrawn' as const, match_status: 'declined' as const },
      'You declined Luba’s offer. The produce is yours and available again.'],
  ])('explains %s in the past list', async (_label, over, text) => {
    await setup([row(over)])
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('shows a failed load instead of an empty screen', async () => {
    sb.rpc.mockImplementation(async () => ({ data: null, error: { message: 'permission denied' } }))
    mine.rows = []
    render(<MemoryRouter><Buyback /></MemoryRouter>)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })
})
