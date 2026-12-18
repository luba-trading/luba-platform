import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sb = vi.hoisted(() => ({ rpc: vi.fn(), settings: vi.fn() }))
vi.mock('../lib/supabase', () => ({
  supabase: {
    rpc: sb.rpc,
    from: () => ({ select: () => ({ maybeSingle: () => sb.settings() }) }),
  },
}))
const pay = vi.hoisted(() => ({ number: undefined as string | undefined }))
vi.mock('../lib/depositInstructions', () => ({
  get momoPayTo() { return { number: pay.number, name: 'Luba Collections' } },
}))

const { default: MomoDepositDialog } = await import('./MomoDepositDialog')

const limits = {
  deposits_enabled: true, momo_deposit_min_ugx: 1_000, momo_deposit_max_ugx: 5_000_000,
  momo_deposit_intent_minutes: 60,
}
const created = {
  id: 'intent-1', amount_ugx: 50_000, momo_network: 'MTN', momo_number: '256772123456',
  reference: 'LB26121900007', status: 'awaiting_payment', expires_at: '2026-12-19T12:00:00Z',
  created_at: '2026-12-19T11:00:00Z', matched_at: null,
}

async function setup() {
  const props = { onClose: vi.fn(), onDone: vi.fn() }
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<MomoDepositDialog {...props} />)
  await screen.findByText(/to UGX 5,000,000/)
  return { user, ...props }
}
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const start = () => screen.getByRole('button', { name: /^(Get reference|Starting…)$/ })

beforeEach(() => {
  pay.number = undefined
  sb.settings.mockReset().mockResolvedValue({ data: limits, error: null })
  sb.rpc.mockReset().mockImplementation((name: string) => Promise.resolve(
    name === 'initiate_momo_deposit' ? { data: 'intent-1', error: null } : { data: [created], error: null }))
  vi.stubGlobal('crypto', { randomUUID: () => 'req-1' })
})

describe('MomoDepositDialog', () => {
  it('cannot start until the number and amount are valid', async () => {
    await setup()
    expect(start()).toBeDisabled()
    fill('Mobile Money number', '0772 123 456')
    expect(start()).toBeDisabled()
    fill('Amount (UGX)', '50,000')
    expect(start()).toBeEnabled()
  })

  it('refuses an amount outside the limits, and says the limit', async () => {
    await setup()
    fill('Mobile Money number', '0772123456')
    fill('Amount (UGX)', '500')
    expect(screen.getByText('The smallest deposit is UGX 1,000.')).toBeInTheDocument()
    expect(start()).toBeDisabled()
    fill('Amount (UGX)', '6,000,000')
    expect(screen.getByText(/largest single deposit is UGX 5,000,000/)).toBeInTheDocument()
    expect(start()).toBeDisabled()
  })

  it('rejects a number that is not Ugandan', async () => {
    await setup()
    fill('Mobile Money number', '12345')
    expect(screen.getByText(/Enter a Ugandan number/)).toBeInTheDocument()
  })

  it('sends the number as 256…, with a request id, and shows the reference to quote', async () => {
    const { user, onDone } = await setup()
    fill('Mobile Money number', '0772 123 456')
    fill('Amount (UGX)', '50,000')
    await user.click(start())

    expect(sb.rpc).toHaveBeenCalledWith('initiate_momo_deposit', {
      _client_request_id: 'req-1', _amount_ugx: 50_000, _momo_network: 'MTN', _momo_number: '256772123456',
    })
    expect(await screen.findByText('LB26121900007')).toBeInTheDocument()
    expect(screen.getByText(/Pay exactly UGX 50,000 from MTN 0772 123 456/)).toBeInTheDocument()
    expect(onDone).toHaveBeenCalled()
  })

  it('shows where to pay only when a collection number is configured', async () => {
    pay.number = '0700000111'
    const { user } = await setup()
    fill('Mobile Money number', '0772123456')
    fill('Amount (UGX)', '50000')
    await user.click(start())
    expect(await screen.findByText(/Send to Luba Collections · 0700000111/)).toBeInTheDocument()
  })

  it('shows the database refusal and stays on the form', async () => {
    sb.rpc.mockResolvedValue({ data: null, error: { message: 'You already have a deposit waiting. Pay for it or cancel it before starting another' } })
    const { user } = await setup()
    fill('Mobile Money number', '0772123456')
    fill('Amount (UGX)', '50000')
    await user.click(start())
    expect(await screen.findByText(/already have a deposit waiting/)).toBeInTheDocument()
    expect(start()).toBeInTheDocument()
  })

  it('says deposits are unavailable and will not start one', async () => {
    sb.settings.mockResolvedValue({ data: { ...limits, deposits_enabled: false }, error: null })
    await setup()
    expect(screen.getByText('Deposits are not available at the moment.')).toBeInTheDocument()
    fill('Mobile Money number', '0772123456')
    fill('Amount (UGX)', '50000')
    expect(start()).toBeDisabled()
  })

  it('keeps the same request id for a retry', async () => {
    sb.rpc.mockImplementationOnce(() => Promise.resolve({ data: null, error: { message: 'network' } }))
    const { user } = await setup()
    fill('Mobile Money number', '0772123456')
    fill('Amount (UGX)', '50000')
    await user.click(start())
    await waitFor(() => expect(start()).toBeEnabled())
    await user.click(start())
    const ids = sb.rpc.mock.calls.filter((c) => c[0] === 'initiate_momo_deposit').map((c) => c[1]._client_request_id)
    expect(ids).toEqual(['req-1', 'req-1'])
  })
})
