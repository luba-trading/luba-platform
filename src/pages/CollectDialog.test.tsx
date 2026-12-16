import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data?: unknown; error: { message: string } | null }

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }))

const auth = vi.hoisted(() => ({ profile: null as { full_name: string | null; phone: string | null } | null }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ profile: auth.profile }) }))

const { default: CollectDialog } = await import('./CollectDialog')

const refuse = (message: string): Result => ({ data: null, error: { message } })

function setup(over: Partial<{ maxGrams: number }> = {}) {
  const props = {
    hubId: 'hub-1', hubName: 'Mbale Hub', commodityId: 'com-1', commodityName: 'Maize',
    maxGrams: 300_000, onClose: vi.fn(), onDone: vi.fn(), ...over,
  }
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<CollectDialog {...props} />)
  return { user, ...props }
}

const request = () => screen.getByRole('button', { name: /Request collection|Requesting…/ })
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const kg = (value: string) => fill('Quantity (kg)', value)

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null })
  auth.profile = { full_name: 'Aelle Okello', phone: '0772123456' }
})

afterEach(() => { vi.useRealTimers() })

describe('The form', () => {
  it('says what is being collected, from where, and how much is available', () => {
    setup()
    expect(screen.getByText('Collect Maize from Mbale Hub')).toBeInTheDocument()
    expect(screen.getByText(/Available to collect: 300 kg/)).toBeInTheDocument()
    expect(screen.getByText(/Reserved produce can’t be sold until it is collected or the request is cancelled/)).toBeInTheDocument()
  })

  it('suggests the investor as the collector, with their phone, and the investor can change both', () => {
    setup()
    expect(screen.getByLabelText('Who will collect')).toHaveValue('Aelle Okello')
    expect(screen.getByLabelText('Their phone (optional)')).toHaveValue('0772123456')
  })

  it('starts empty when the profile has no name or phone', () => {
    auth.profile = { full_name: null, phone: null }
    setup()
    expect(screen.getByLabelText('Who will collect')).toHaveValue('')
    expect(screen.getByLabelText('Their phone (optional)')).toHaveValue('')
  })

  it('stays off until there is a quantity', () => {
    setup()
    expect(request()).toBeDisabled()
    kg('50')
    expect(request()).toBeEnabled()
  })

  it('needs someone to collect, and a name of spaces does not count', () => {
    setup()
    kg('50')
    fill('Who will collect', '   ')
    expect(request()).toBeDisabled()
    fill('Who will collect', 'Sam Kato')
    expect(request()).toBeEnabled()
  })

  it('does not need a phone or a date', () => {
    setup()
    kg('50')
    fill('Their phone (optional)', '')
    expect(request()).toBeEnabled()
  })
})

describe('The quantity', () => {
  it('accepts exactly what is available, and refuses a gram more, saying how much there is', () => {
    setup()
    kg('300')
    expect(request()).toBeEnabled()
    kg('300.001')
    expect(request()).toBeDisabled()
    expect(screen.getByText('You have 300 kg available here.')).toBeInTheDocument()
  })

  it.each([['0'], ['-5'], ['abc'], ['1.2345'], ['1e3'], ['5 kg']])('refuses “%s”', (typed) => {
    setup()
    kg(typed)
    expect(screen.getByText('Enter a quantity in kg.')).toBeInTheDocument()
    expect(request()).toBeDisabled()
  })

  it.each([['12.5', 12_500], ['1,250', 1_250_000], ['0.001', 1]])('reads “%s” as whole grams', async (typed, grams) => {
    const { user } = setup({ maxGrams: 5_000_000 })
    kg(typed)
    await user.click(request())
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
    expect(rpc.mock.calls[0][1]).toMatchObject({ _grams: grams })
  })

  it('shows nothing wrong while the box is still empty', () => {
    setup()
    expect(screen.queryByText('Enter a quantity in kg.')).not.toBeInTheDocument()
  })
})

describe('The preferred date', () => {
  it('cannot be earlier than today in Kampala, even when it is still yesterday in UTC', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-16T22:30:00Z')) // 01:30 on 17 December in Kampala
    setup()
    expect(screen.getByLabelText('Preferred date (optional)')).toHaveAttribute('min', '2026-12-17')
  })
})

describe('Requesting', () => {
  it('reserves the stock with whole grams, the collector trimmed, and the optional fields as given', async () => {
    const { user, onDone } = setup()
    kg('12.5')
    fill('Who will collect', '  Sam Kato  ')
    fill('Their phone (optional)', '  0701000000 ')
    fill('Preferred date (optional)', '2026-12-24')
    await user.click(request())

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('request_collection', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _hub_id: 'hub-1', _commodity_id: 'com-1', _grams: 12_500,
      _collector_name: 'Sam Kato', _collector_phone: '0701000000', _preferred_date: '2026-12-24',
    })
  })

  it('sends null, not empty text, for a phone and date left blank', async () => {
    const { user } = setup()
    kg('10')
    fill('Their phone (optional)', '   ')
    await user.click(request())

    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
    expect(rpc.mock.calls[0][1]).toMatchObject({ _collector_phone: null, _preferred_date: null })
  })

  it('tells the investor the quantity is set aside and that the collector needs the code, and stops asking', async () => {
    const { user, onClose } = setup()
    kg('12.5')
    await user.click(request())

    expect(await screen.findByText(/12.5 kg is set aside for you/)).toBeInTheDocument()
    expect(screen.getByText(/The person collecting must give that code at the hub/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Request collection' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Quantity (kg)')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled() // they read the message, then close it themselves

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows the database’s refusal, such as stock already reserved, and does not report success', async () => {
    rpc.mockResolvedValue(refuse('That produce is already reserved.'))
    const { user, onDone } = setup()
    kg('10')
    await user.click(request())

    expect(await screen.findByText('That produce is already reserved.')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.queryByText(/is set aside for you/)).not.toBeInTheDocument()
    expect(request()).toBeEnabled() // they can try again
  })

  it('reuses one request id when the investor retries after a failure, so stock is never reserved twice', async () => {
    rpc.mockResolvedValueOnce(refuse('Connection lost')).mockResolvedValueOnce({ data: null, error: null })
    const { user } = setup()
    kg('10')

    await user.click(request())
    expect(await screen.findByText('Connection lost')).toBeInTheDocument()
    await user.click(request())
    expect(await screen.findByText(/is set aside for you/)).toBeInTheDocument()

    const [a, b] = rpc.mock.calls.map(([, args]) => (args as { _client_request_id: string })._client_request_id)
    expect(a).toBe(b)
  })

  it('clears an old refusal when the next try starts', async () => {
    rpc.mockResolvedValueOnce(refuse('First problem.')).mockResolvedValueOnce({ data: null, error: null })
    const { user } = setup()
    kg('10')
    await user.click(request())
    expect(await screen.findByText('First problem.')).toBeInTheDocument()
    await user.click(request())
    await waitFor(() => expect(screen.queryByText('First problem.')).not.toBeInTheDocument())
  })

  it('locks while sending, so a second tap cannot reserve twice', async () => {
    let finish: (v: Result) => void = () => {}
    rpc.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { user, onDone } = setup()
    kg('10')
    await user.click(request())

    expect(request()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(request())
    expect(rpc).toHaveBeenCalledTimes(1)

    finish({ data: null, error: null })
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
  })

  it('reserves nothing if the investor cancels', async () => {
    const { user, onClose, onDone } = setup()
    kg('10')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onDone).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
})
