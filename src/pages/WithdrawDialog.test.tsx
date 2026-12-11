import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayoutDestination, WithdrawalSettings } from '../lib/types'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }))

const { default: WithdrawDialog } = await import('./WithdrawDialog')

const settings: WithdrawalSettings = {
  withdrawals_enabled: true, withdrawal_fee_ugx: 500, withdrawal_min_ugx: 5_000,
  withdrawal_max_ugx: 5_000_000, payout_destination_cooldown_hours: 24, payout_destination_max: 5,
}

const dest = (over: Partial<PayoutDestination> = {}): PayoutDestination => ({
  id: 'dest-1', method: 'mobile_money', momo_network: 'MTN', momo_number: '256772123456',
  bank_name: null, bank_account_name: null, bank_account_number: null,
  usable_from: new Date(Date.now() - 3_600_000).toISOString(),
  created_at: new Date(Date.now() - 90_000_000).toISOString(), ...over,
})

function setup(opts: { balance?: number; destinations?: PayoutDestination[] } = {}) {
  const props = {
    balance: opts.balance ?? 100_000, settings, destinations: opts.destinations ?? [dest()],
    onAddDestination: vi.fn(), onClose: vi.fn(), onDone: vi.fn(),
  }
  const user = userEvent.setup()
  render(<WithdrawDialog {...props} />)
  return { user, ...props }
}

const amountField = () => screen.getByLabelText('Amount (UGX)')
const submit = () => screen.getByRole('button', { name: /Request withdrawal|Submitting/ })

beforeEach(() => rpc.mockReset())

describe('WithdrawDialog amount checks', () => {
  it.each([
    ['1,000', 'The minimum is UGX 5,000.'],
    ['6,000,000', 'The maximum is UGX 5,000,000 per request.'],
    ['12.5', 'Enter a whole number of shillings.'],
    ['0', 'Enter a whole number of shillings.'],
  ])('rejects %s', async (typed, message) => {
    const { user } = setup({ balance: 10_000_000 })
    await user.type(amountField(), typed)
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(submit()).toBeDisabled()
  })

  it('counts the fee against the balance', async () => {
    const { user } = setup({ balance: 10_000 })

    await user.type(amountField(), '10,000') // 10,000 + 500 fee > 10,000
    expect(screen.getByText('More than your wallet balance.')).toBeInTheDocument()
    expect(submit()).toBeDisabled()

    await user.clear(amountField())
    await user.type(amountField(), '9,500') // exactly the balance with the fee
    expect(submit()).toBeEnabled()
  })

  it('tells the investor the total that will leave the wallet', async () => {
    const { user } = setup()
    await user.type(amountField(), '20,000')
    expect(screen.getByText('UGX 20,500 will leave your wallet.')).toBeInTheDocument()
  })
})

describe('WithdrawDialog submission', () => {
  it('sends the amount in whole shillings to the preselected destination', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null })
    const { user, onDone } = setup()

    await user.type(amountField(), '20,000')
    await user.click(submit())

    expect(rpc).toHaveBeenCalledExactlyOnceWith('request_withdrawal', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _amount_ugx: 20000, _destination_id: 'dest-1',
    })
    expect(await screen.findByText(/Your request for UGX 20,000 has been received/)).toBeInTheDocument()
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('reuses one request id for a retry, so a retry can never pay twice', async () => {
    rpc
      .mockResolvedValueOnce({ data: null, error: { message: 'Network hiccup' } })
      .mockResolvedValueOnce({ data: null, error: null })
    const { user } = setup()

    await user.type(amountField(), '20,000')
    await user.click(submit())
    expect(await screen.findByText('Network hiccup')).toBeInTheDocument()
    await user.click(submit())

    const ids = rpc.mock.calls.map((c) => c[1]._client_request_id)
    expect(ids).toHaveLength(2)
    expect(ids[0]).toBe(ids[1])
  })

  it('shows the server refusal and does not report success', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'Withdrawals are restricted on this account' } })
    const { user, onDone } = setup()

    await user.type(amountField(), '20,000')
    await user.click(submit())

    expect(await screen.findByText('Withdrawals are restricted on this account')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.queryByText(/has been received/)).not.toBeInTheDocument()
  })

  it('uses a different request id for each new form', async () => {
    rpc.mockResolvedValue({ data: null, error: null })
    const first = setup()
    await first.user.type(amountField(), '20,000')
    await first.user.click(submit())
    await screen.findByText(/has been received/)
    cleanup()

    const second = setup()
    await second.user.type(amountField(), '20,000')
    await second.user.click(submit())
    await screen.findByText(/has been received/)

    const [a, b] = rpc.mock.calls.map((c) => c[1]._client_request_id)
    expect(a).not.toBe(b)
  })
})

describe('WithdrawDialog destinations', () => {
  it('asks the investor to add one when none is saved', async () => {
    const { user, onAddDestination } = setup({ destinations: [] })
    await user.type(amountField(), '20,000')

    expect(submit()).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Add one' }))
    expect(onAddDestination).toHaveBeenCalledTimes(1)
  })

  it('will not pay to a destination that is still in its cooldown', async () => {
    const waiting = dest({ usable_from: new Date(Date.now() + 3_600_000).toISOString() })
    const { user } = setup({ destinations: [waiting] })

    await user.type(amountField(), '20,000')

    expect(submit()).toBeDisabled()
    expect(rpc).not.toHaveBeenCalled()
  })

  it('preselects the first destination that is already usable, skipping one in cooldown', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null })
    const waiting = dest({ id: 'dest-new', usable_from: new Date(Date.now() + 3_600_000).toISOString() })
    const { user } = setup({ destinations: [waiting, dest({ id: 'dest-old' })] })

    await user.type(amountField(), '20,000')
    await user.click(submit())

    expect(rpc).toHaveBeenCalledWith('request_withdrawal', expect.objectContaining({ _destination_id: 'dest-old' }))
  })
})
