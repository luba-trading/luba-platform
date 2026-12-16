import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data?: unknown; error: { message: string } | null }

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }))

const auth = vi.hoisted(() => ({ profile: null as { full_name: string | null; phone: string | null } | null }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ profile: auth.profile }) }))

const { default: AddDestinationDialog } = await import('./AddDestinationDialog')

const refuse = (message: string): Result => ({ data: null, error: { message } })

function setup(cooldownHours = 24) {
  const props = { cooldownHours, onClose: vi.fn(), onDone: vi.fn() }
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<AddDestinationDialog {...props} />)
  return { user, ...props }
}

const save = () => screen.getByRole('button', { name: /Save destination|Saving…/ })
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const chooseBank = (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Bank' }))

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null })
  auth.profile = { full_name: 'Aelle Okello', phone: '0772123456' }
})

describe('Mobile Money', () => {
  it('starts as MTN Mobile Money, using the number on the investor’s profile', () => {
    setup()
    expect(screen.getByLabelText('Mobile number')).toHaveValue('0772123456')
    expect(save()).toBeEnabled()
  })

  it.each([
    ['0772123456'], ['0772 123 456'], ['+256772123456'], ['256772123456'], ['256 772 123456'], ['0701234567'],
  ])('accepts %s', (number) => {
    setup()
    fill('Mobile number', number)
    expect(save()).toBeEnabled()
  })

  it.each([
    [''], ['   '], ['0672123456'], ['077212345'], ['07721234567'], ['abc'], ['+25677212345'], ['0772-123-456'], ['25577212345'],
  ])('refuses “%s”', (number) => {
    setup()
    fill('Mobile number', number)
    expect(save()).toBeDisabled()
  })

  it('starts empty, and off, when the profile has no number', () => {
    auth.profile = { full_name: 'Aelle Okello', phone: null }
    setup()
    expect(screen.getByLabelText('Mobile number')).toHaveValue('')
    expect(save()).toBeDisabled()
  })

  it('saves the destination with the number as typed, which the database reduces to digits', async () => {
    const { user, onDone, onClose } = setup()
    fill('Mobile number', '0772 123456')
    await user.click(save())

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('add_payout_destination', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _method: 'mobile_money', _momo_network: 'MTN', _momo_number: '0772 123456',
    })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('saves an Airtel number as Airtel', async () => {
    const { user } = setup()
    await user.click(screen.getByLabelText('Network'))
    await user.click(await screen.findByRole('option', { name: 'Airtel' }))
    fill('Mobile number', '0701234567')
    await user.click(save())

    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
    expect(rpc.mock.calls[0][1]).toMatchObject({ _momo_network: 'AIRTEL', _momo_number: '0701234567' })
  })

  it('sends no bank details with a Mobile Money destination, even if bank fields were filled in first', async () => {
    const { user } = setup()
    await chooseBank(user)
    fill('Bank', 'Stanbic')
    fill('Account number', '9030001234567')
    await user.click(screen.getByRole('button', { name: 'Mobile Money' }))
    await user.click(save())

    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1))
    const args = rpc.mock.calls[0][1] as Record<string, unknown>
    expect(args._method).toBe('mobile_money')
    expect(Object.keys(args).filter((k) => k.startsWith('_bank'))).toEqual([])
  })
})

describe('Bank', () => {
  it('asks for the bank, the account name and the account number, with the name filled in from the profile', async () => {
    const { user } = setup()
    await chooseBank(user)
    expect(screen.getByLabelText('Account name')).toHaveValue('Aelle Okello')
    expect(screen.getByLabelText('Bank')).toHaveValue('')
    expect(screen.getByLabelText('Account number')).toHaveValue('')
    expect(screen.queryByLabelText('Mobile number')).not.toBeInTheDocument()
  })

  it('needs all three, even though the Mobile Money number was valid', async () => {
    const { user } = setup()
    await chooseBank(user)
    expect(save()).toBeDisabled()
    fill('Bank', 'Stanbic')
    expect(save()).toBeDisabled()
    fill('Account number', '9030001234567')
    expect(save()).toBeEnabled()
  })

  it.each([['Bank'], ['Account name'], ['Account number']])('does not accept a blank or spaces-only “%s”', async (label) => {
    const { user } = setup()
    await chooseBank(user)
    fill('Bank', 'Stanbic')
    fill('Account number', '9030001234567')
    expect(save()).toBeEnabled()
    fill(label, '   ')
    expect(save()).toBeDisabled()
  })

  it('has no name to fill in when the profile has none, and then needs one', async () => {
    auth.profile = { full_name: null, phone: null }
    const { user } = setup()
    await chooseBank(user)
    fill('Bank', 'Stanbic')
    fill('Account number', '9030001234567')
    expect(screen.getByLabelText('Account name')).toHaveValue('')
    expect(save()).toBeDisabled()
  })

  it('saves the bank details and no Mobile Money fields', async () => {
    const { user, onDone, onClose } = setup()
    await chooseBank(user)
    fill('Bank', 'Stanbic')
    fill('Account number', '9030001234567')
    await user.click(save())

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(rpc).toHaveBeenCalledExactlyOnceWith('add_payout_destination', {
      _client_request_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      _method: 'bank', _bank_name: 'Stanbic', _bank_account_name: 'Aelle Okello', _bank_account_number: '9030001234567',
    })
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('keeps what was typed for Mobile Money when switching to Bank and back', async () => {
    const { user } = setup()
    fill('Mobile number', '0701234567')
    await chooseBank(user)
    await user.click(screen.getByRole('button', { name: 'Mobile Money' }))
    expect(screen.getByLabelText('Mobile number')).toHaveValue('0701234567')
  })
})

describe('What the investor is told', () => {
  it('says the account must be in their verified name, using the name on the profile', () => {
    setup()
    expect(screen.getByText(/in your verified name, Aelle Okello, or withdrawals to it will be declined/)).toBeInTheDocument()
  })

  it('does not leave a stray comma when the profile has no name', () => {
    auth.profile = { full_name: null, phone: null }
    setup()
    expect(screen.getByText(/in your verified name, or withdrawals to it will be declined/)).toBeInTheDocument()
  })

  it.each([
    [24, /a new destination can be used for withdrawals 24 hours after you save it/],
    [48, /48 hours after you save it/],
    [1, /withdrawals 1 hour after you save it/],
  ])('explains the %i-hour cooldown before a new destination can be used', (hours, text) => {
    setup(hours)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('says nothing about a cooldown when there is none', () => {
    setup(0)
    expect(screen.queryByText(/a new destination can be used/)).not.toBeInTheDocument()
  })
})

describe('Saving', () => {
  it('shows the database’s refusal, and does not report success or close', async () => {
    rpc.mockResolvedValue(refuse('You can save at most 5 destinations.'))
    const { user, onDone, onClose } = setup()
    await user.click(save())

    expect(await screen.findByText('You can save at most 5 destinations.')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
    expect(save()).toBeEnabled() // they can fix it and try again
  })

  it('reuses one request id when the investor retries after a failure, so it cannot be saved twice', async () => {
    rpc.mockResolvedValueOnce(refuse('Connection lost')).mockResolvedValueOnce({ data: null, error: null })
    const { user, onClose } = setup()

    await user.click(save())
    expect(await screen.findByText('Connection lost')).toBeInTheDocument()
    await user.click(save())
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))

    const [a, b] = rpc.mock.calls.map(([, args]) => (args as { _client_request_id: string })._client_request_id)
    expect(a).toBe(b)
  })

  it('clears an old refusal when the next try starts', async () => {
    rpc.mockResolvedValueOnce(refuse('First problem.')).mockResolvedValueOnce({ data: null, error: null })
    const { user } = setup()
    await user.click(save())
    expect(await screen.findByText('First problem.')).toBeInTheDocument()
    await user.click(save())
    await waitFor(() => expect(screen.queryByText('First problem.')).not.toBeInTheDocument())
  })

  it('locks while saving, so a second tap cannot save twice', async () => {
    let finish: (v: Result) => void = () => {}
    rpc.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { user, onClose } = setup()
    await user.click(save())

    expect(save()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(save())
    expect(rpc).toHaveBeenCalledTimes(1)

    finish({ data: null, error: null })
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  })

  it('saves nothing if the investor cancels', async () => {
    const { user, onClose, onDone } = setup()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onDone).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
  })
})
