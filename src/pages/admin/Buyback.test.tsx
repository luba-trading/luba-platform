import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BuybackQueueRow } from '../../lib/types'

type Result = { data?: unknown; error: { message: string } | null }

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../lib/supabase', () => ({ supabase: { rpc } }))

const { default: AdminBuyback } = await import('./Buyback')

/** A request that has no offer yet: 100 kg asked at UGX 1,500 a kg, UGX 150,000 for the lot. */
const request = (over: Partial<BuybackQueueRow> = {}): BuybackQueueRow => ({
  request_id: 'req-1', investor_name: 'Aelle Okello', investor_phone: '0772123456', hub: 'Mbale Hub', commodity: 'Maize',
  grams: 100_000, asking_price_per_kg: 1_500, wants: 'funded', note: null, status: 'open',
  requested_at: '2026-12-10T08:00:00Z', match_id: null, match_grams: null, match_price_per_kg: null,
  match_net_ugx: null, funded: null, due_at: null, match_status: null, available_ugx: 1_000_000, ...over,
})

/** The investor accepted: Luba now owes 110,000. */
const agreed = (over: Partial<BuybackQueueRow> = {}) => request({
  status: 'matched', match_id: 'match-1', match_grams: 80_000, match_price_per_kg: 1_400, match_net_ugx: 110_000,
  funded: false, due_at: '2026-12-20T00:00:00Z', match_status: 'reserved', ...over,
})

/** Luba made an offer and the investor has not answered. */
const offered = (over: Partial<BuybackQueueRow> = {}) => agreed({ status: 'quoted', ...over })

/** What `list_buyback_queue` returns now; changed between calls to prove the screen reloads. */
const queue = { rows: [] as BuybackQueueRow[] }

const loads = () => rpc.mock.calls.filter(([n]) => n === 'list_buyback_queue').length
const calls = (name: string) => rpc.mock.calls.filter(([n]) => n === name)
const refuse = (message: string): Result => ({ data: null, error: { message } })

function answer(overrides: Record<string, Result | (() => Promise<Result>)> = {}) {
  rpc.mockReset().mockImplementation(async (name: string) => {
    if (name in overrides) {
      const o = overrides[name]
      return typeof o === 'function' ? o() : o
    }
    return name === 'list_buyback_queue' ? { data: queue.rows, error: null } : { data: null, error: null }
  })
}

async function setup(rows: BuybackQueueRow[] = []) {
  queue.rows = rows
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<AdminBuyback />)
  await waitFor(() => expect(loads()).toBeGreaterThan(0))
  await waitFor(() => expect(screen.queryByRole('progressbar')).not.toBeInTheDocument())
  return user
}

const dialog = () => screen.getByRole('dialog')
const fill = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } })
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

beforeEach(() => answer())

describe('What Luba can fund, and what needs a price', () => {
  it('shows the cash Luba can fund right now', async () => {
    await setup([request({ available_ugx: 2_500_000 })])
    expect(screen.getByText('UGX 2,500,000')).toBeInTheDocument()
  })

  it('shows zero rather than a blank when the queue is empty', async () => {
    await setup()
    expect(screen.getByText('UGX 0')).toBeInTheDocument()
    expect(screen.getByText('Nobody has asked Luba to buy anything yet.')).toBeInTheDocument()
  })

  it('lists a request with who asked, what they asked, the value of the lot, and what they need', async () => {
    await setup([request({ note: 'School fees due' })])
    expect(screen.getByText('Waiting for a price')).toBeInTheDocument()
    expect(screen.getByText('100 kg of Maize at Mbale Hub')).toBeInTheDocument()
    expect(screen.getByText('Needs a price')).toBeInTheDocument()
    expect(screen.getByText(/Aelle Okello · 0772123456 asks UGX 1,500 per kg/)).toBeInTheDocument()
    expect(screen.getByText(/UGX 150,000 for the lot/)).toBeInTheDocument()
    expect(screen.getByText(/and wants the money now/)).toBeInTheDocument()
    expect(screen.getByText('“School fees due”')).toBeInTheDocument()
  })

  it('says when the investor can wait for a date', async () => {
    await setup([request({ wants: 'conditional' })])
    expect(screen.getByText(/and can wait for a date/)).toBeInTheDocument()
  })

  it('copes with an investor whose name and phone are missing', async () => {
    await setup([request({ investor_name: null, investor_phone: null })])
    expect(screen.getByText(/Investor asks UGX 1,500 per kg/)).toBeInTheDocument()
  })

  it('shows a failed load instead of an empty queue', async () => {
    answer({ list_buyback_queue: refuse('permission denied') })
    render(<AdminBuyback />)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })
})

describe('Quoting a price', () => {
  async function open(over: Partial<BuybackQueueRow> = {}) {
    const user = await setup([request(over)])
    await user.click(screen.getByRole('button', { name: 'Quote a price' }))
    return user
  }
  const kg = () => screen.getByLabelText('How much, in kg')
  const price = () => screen.getByLabelText('Price per kg')
  const send = () => within(dialog()).getByRole('button', { name: /Send the offer|Sending…/ })
  const chooseFunded = async (user: ReturnType<typeof userEvent.setup>, label: RegExp) => {
    await user.click(screen.getByLabelText('Can Luba pay now?'))
    await user.click(await screen.findByRole('option', { name: label }))
  }

  it('starts at what the investor asked for', async () => {
    await open()
    expect(within(dialog()).getByText('Quote Maize to Aelle Okello')).toBeInTheDocument()
    expect(kg()).toHaveValue('100')
    expect(price()).toHaveValue('1500')
    expect(within(dialog()).getByText('Comes to UGX 150,000 in total')).toBeInTheDocument()
    expect(send()).toBeEnabled()
  })

  it('starts as a funded offer when the investor wants money now, and as a dated one when they can wait', async () => {
    await open()
    expect(within(dialog()).getByText(/paid the moment they accept/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Pay within, days')).not.toBeInTheDocument()
  })

  it('starts as a dated offer when the investor can wait, with seven days', async () => {
    await open({ wants: 'conditional' })
    expect(within(dialog()).getByText(/The arrangement expires if Luba misses the date/)).toBeInTheDocument()
    expect(screen.getByLabelText('Pay within, days')).toHaveValue('7')
  })

  it('refuses more than the investor asked for, and accepts less or exactly that', async () => {
    await open()
    fill(kg(), '100.001')
    expect(send()).toBeDisabled()
    expect(kg()).toBeInvalid()
    fill(kg(), '60')
    expect(send()).toBeEnabled()
    fill(kg(), '100')
    expect(send()).toBeEnabled()
  })

  it.each([['0'], ['-1'], ['abc']])('refuses the quantity “%s”', async (typed) => {
    await open()
    fill(kg(), typed)
    expect(send()).toBeDisabled()
    expect(kg()).toBeInvalid()
  })

  it.each([['0'], ['-5'], ['abc']])('refuses the price “%s”', async (typed) => {
    await open()
    fill(price(), typed)
    expect(send()).toBeDisabled()
  })

  it('shows the total, rounded down to a whole shilling', async () => {
    await open()
    fill(kg(), '12.5')
    fill(price(), '1,333')
    expect(within(dialog()).getByText('Comes to UGX 16,662 in total')).toBeInTheDocument() // 16,662.5 floors
  })

  describe('a funded offer is capped by the cash available', () => {
    it('refuses an amount above it', async () => {
      await open({ available_ugx: 100_000 })
      expect(send()).toBeDisabled()
      expect(kg()).toBeInvalid()
    })

    it('accepts an amount up to the cash available and refuses one shilling more', async () => {
      await open({ available_ugx: 100_000 })
      fill(kg(), '66.667') // 66,667 g × 1,500 = 100,000.5, rounded down to exactly 100,000
      expect(send()).toBeEnabled()
      fill(kg(), '66.668') // 100,002
      expect(send()).toBeDisabled()
    })

    it('does not apply to an offer with a date, which moves no money today', async () => {
      const user = await open({ available_ugx: 100_000 })
      expect(send()).toBeDisabled()
      await chooseFunded(user, /No — agree a date instead/)
      expect(send()).toBeEnabled()
      expect(screen.getByLabelText('Pay within, days')).toBeInTheDocument()
    })
  })

  it('sends a funded offer with no date, in whole grams and shillings', async () => {
    const user = await open()
    fill(kg(), '40')
    fill(price(), '1,400')
    await user.click(send())

    await gone()
    expect(calls('quote_buyback')).toEqual([['quote_buyback', {
      _request_id: 'req-1', _grams: 40_000, _price_per_kg: 1_400, _funded: true, _days_to_settle: null,
    }]])
  })

  it('sends a conditional offer with the number of days to settle', async () => {
    const user = await open({ wants: 'conditional' })
    fill(screen.getByLabelText('Pay within, days'), '14')
    await user.click(send())

    await gone()
    expect(calls('quote_buyback')).toEqual([['quote_buyback', {
      _request_id: 'req-1', _grams: 100_000, _price_per_kg: 1_500, _funded: false, _days_to_settle: 14,
    }]])
  })

  it('reloads the queue after sending, so the request moves to “waiting on the investor”', async () => {
    const user = await open()
    const before = loads()
    queue.rows = [offered({ funded: true })]
    await user.click(send())

    await gone()
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(await screen.findByText('Offered, waiting on the investor')).toBeInTheDocument()
    expect(screen.queryByText('Waiting for a price')).not.toBeInTheDocument()
  })

  it('shows the database’s refusal and keeps the form open to fix', async () => {
    answer({ quote_buyback: refuse('The trading account cannot cover this.') })
    const user = await open()
    const before = loads()
    await user.click(send())

    expect(await within(dialog()).findByText('The trading account cannot cover this.')).toBeInTheDocument()
    expect(send()).toBeEnabled()
    expect(loads()).toBe(before)
  })

  it('locks while sending, so a second tap cannot send two offers', async () => {
    let finish: (v: Result) => void = () => {}
    answer({ quote_buyback: () => new Promise((resolve) => { finish = resolve }) })
    const user = await open()
    await user.click(send())

    expect(send()).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(send())
    expect(calls('quote_buyback')).toHaveLength(1)

    finish({ data: null, error: null })
    await gone()
  })

  it('sends nothing if the admin cancels', async () => {
    const user = await open()
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    await gone()
    expect(calls('quote_buyback')).toHaveLength(0)
  })

  // KNOWN GAP. `problem` holds a specific reason for every refusal, including how far a funded offer
  // is over the cash available, but the form only uses it as `error={!!problem}`; the helper text is
  // fixed, so the admin sees a disabled button and a red field with no explanation. (A price problem
  // also reddens the quantity field, not the price.) Change to ordinary `it` once the reason shows.
  it.fails.each([
    ['100.001', '1500', 'They asked for 100 kg; offer that or less.'],
    ['0', '1500', 'Enter a quantity in kg.'],
    ['10', '0', 'Enter a price per kg.'],
  ])('tells the admin why kg=%s price=%s is refused', async (q, p, message) => {
    await open()
    fill(kg(), q)
    fill(price(), p)
    expect(within(dialog()).getByText(message)).toBeInTheDocument()
  })

  it.fails('tells the admin how far a funded offer is over the cash available', async () => {
    await open({ available_ugx: 100_000 })
    expect(within(dialog()).getByText('That needs UGX 150,000 and only UGX 100,000 is available.')).toBeInTheDocument()
  })

  // KNOWN GAP. The screen's own comment says "The form will not submit a conditional offer without
  // [a date]", but `ready` never looks at the days field: an empty box is sent as 0 days, and
  // "abc" as NaN. `it.fails` passes while the gap exists and starts failing once the form checks
  // it, at which point change these to ordinary `it`.
  it.fails.each([[''], ['0'], ['-3'], ['abc'], ['2.5']])('refuses a conditional offer with “%s” days to settle', async (typed) => {
    await open({ wants: 'conditional' })
    fill(screen.getByLabelText('Pay within, days'), typed)
    expect(send()).toBeDisabled()
  })
})

describe('Paying for what the investor accepted', () => {
  it('lists an accepted arrangement with what is owed and the deadline', async () => {
    await setup([agreed()])
    expect(screen.getByText('Agreed, waiting for Luba to pay')).toBeInTheDocument()
    expect(screen.getByText('80 kg of Maize, UGX 110,000 to pay')).toBeInTheDocument()
    expect(screen.getByText('Conditional — waiting to pay')).toBeInTheDocument()
    expect(screen.getByText(/Aelle Okello accepted UGX 1,400 per kg, due/)).toBeInTheDocument()
    expect(screen.getByText(/the arrangement expires and the produce goes back to them/)).toBeInTheDocument()
  })

  it('does not call an offer the investor has not answered “agreed”', async () => {
    await setup([offered()])
    expect(screen.queryByText('Agreed, waiting for Luba to pay')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pay UGX/ })).not.toBeInTheDocument()
  })

  it('does not list an expired or settled match as owed', async () => {
    await setup([agreed({ match_status: 'expired' }), agreed({ request_id: 'r2', match_id: 'm2', match_status: 'settled', status: 'completed' })])
    expect(screen.queryByText('Agreed, waiting for Luba to pay')).not.toBeInTheDocument()
  })

  it('cannot be paid when the cash is not there, and says what to do instead', async () => {
    await setup([agreed({ available_ugx: 109_999 })])
    expect(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' })).toBeDisabled()
    expect(screen.getByText(/Not enough cash to settle this/)).toBeInTheDocument()
  })

  it('can be paid when the cash is exactly enough', async () => {
    await setup([agreed({ available_ugx: 110_000 })])
    expect(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' })).toBeEnabled()
    expect(screen.queryByText(/Not enough cash/)).not.toBeInTheDocument()
  })

  it('spells out, before the admin confirms, what moves and that it is final', async () => {
    const user = await setup([agreed()])
    await user.click(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' }))
    expect(within(dialog()).getByText('Pay UGX 110,000?')).toBeInTheDocument()
    expect(within(dialog()).getByText(/80 kg of Maize becomes Luba’s the moment this is confirmed/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/UGX 110,000 leaves the trading account for Aelle Okello’s wallet/)).toBeInTheDocument()
    expect(within(dialog()).getByText(/This cannot be undone/)).toBeInTheDocument()
  })

  it('sends settle_buyback for that match, closes, and reloads to show it gone', async () => {
    const user = await setup([agreed()])
    const before = loads()
    queue.rows = []

    await user.click(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Confirm payment' }))

    await gone()
    expect(calls('settle_buyback')).toEqual([['settle_buyback', { _match_id: 'match-1' }]])
    await waitFor(() => expect(loads()).toBe(before + 1))
    expect(screen.queryByText('Agreed, waiting for Luba to pay')).not.toBeInTheDocument()
  })

  it('keeps the dialog and the arrangement in place when the database refuses', async () => {
    answer({ settle_buyback: refuse('The deadline has passed.') })
    const user = await setup([agreed()])
    const before = loads()

    await user.click(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Confirm payment' }))

    expect(await within(dialog()).findByText('The deadline has passed.')).toBeInTheDocument()
    expect(within(dialog()).getByRole('button', { name: 'Confirm payment' })).toBeEnabled()
    expect(loads()).toBe(before)
    expect(screen.getByText('Agreed, waiting for Luba to pay')).toBeInTheDocument()
  })

  it('locks while paying, so a second tap cannot pay twice', async () => {
    let finish: (v: Result) => void = () => {}
    answer({ settle_buyback: () => new Promise((resolve) => { finish = resolve }) })
    const user = await setup([agreed()])

    await user.click(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Confirm payment' }))

    expect(within(dialog()).getByRole('button', { name: 'Paying…' })).toBeDisabled()
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(within(dialog()).getByRole('button', { name: 'Paying…' }))
    expect(calls('settle_buyback')).toHaveLength(1)

    finish({ data: null, error: null })
    await gone()
  })

  it('pays nothing if the admin cancels', async () => {
    const user = await setup([agreed()])
    await user.click(screen.getByRole('button', { name: 'Pay UGX 110,000 and take the stock' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    await gone()
    expect(calls('settle_buyback')).toHaveLength(0)
  })
})

describe('Offers the investor has not answered', () => {
  it('says a funded offer pays immediately on acceptance', async () => {
    await setup([offered({ funded: true })])
    expect(screen.getByText('Offered, waiting on the investor')).toBeInTheDocument()
    expect(screen.getByText(/80 kg of Maize to Aelle Okello for UGX 110,000/)).toBeInTheDocument()
    expect(screen.getByText(/they accept and it is paid immediately/)).toBeInTheDocument()
  })

  it('says a dated offer is waiting on the investor to accept the date', async () => {
    await setup([offered({ funded: false })])
    expect(screen.getByText(/waiting on them to accept a date of/)).toBeInTheDocument()
  })

  it('has no payment button for an offer nobody has accepted', async () => {
    await setup([offered({ funded: true })])
    expect(screen.queryByRole('button', { name: /Pay UGX/ })).not.toBeInTheDocument()
  })
})

describe('buy-back expiry', () => {
  it('runs the expiry, reloads and says how many expired', async () => {
    answer({ run_buyback_expiry: { data: 2, error: null } })
    const user = await setup([agreed()])
    await user.click(await screen.findByRole('button', { name: 'Run expiry now' }))
    expect(await screen.findByText(/Expired: 2\./)).toBeInTheDocument()
    expect(calls('run_buyback_expiry')).toHaveLength(1)
    expect(loads()).toBe(2)
  })
})
