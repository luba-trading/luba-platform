import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sb = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn(), from: vi.fn() }))
vi.mock('../lib/supabase', () => ({
  supabase: { rpc: sb.rpc, storage: { from: sb.from } },
}))
vi.mock('../auth/AuthProvider', () => ({
  useAuth: () => ({ session: { user: { id: 'user-1' } } }),
}))

// `depositAccountConfigured` is read when the dialog renders, so a getter lets one
// test turn the bank account off without re-importing the module.
const account = vi.hoisted(() => ({ configured: true }))
vi.mock('../lib/depositInstructions', () => ({
  depositAccount: { bankName: 'Stanbic', accountName: 'Luba Trust Account', accountNumber: '9030001234567' },
  get depositAccountConfigured() { return account.configured },
}))

const { default: DepositDialog } = await import('./DepositDialog')

const MB = 1024 * 1024

function setup() {
  const props = { open: true, onClose: vi.fn(), onDone: vi.fn() }
  // A disabled MUI button has pointer-events: none; let the test tap it anyway to prove it does nothing.
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<DepositDialog {...props} />)
  return { user, ...props }
}

const submit = () => screen.getByRole('button', { name: /^(Submit|Submitting…)$/ })
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const fileInput = () => document.querySelector('input[type=file]') as HTMLInputElement
const pick = (file: File) => fireEvent.change(fileInput(), { target: { files: [file] } })
const proof = (name = 'receipt.pdf', type = 'application/pdf') => new File(['x'], name, { type })

/** Fills every field so only the one under test is missing or wrong. */
function fillAll(amount = '50,000', reference = 'TXN-001') {
  fill('Amount (UGX)', amount)
  fill('Bank reference', reference)
  pick(proof())
}

beforeEach(() => {
  sb.rpc.mockReset().mockResolvedValue({ error: null })
  sb.upload.mockReset().mockResolvedValue({ error: null })
  sb.from.mockReset().mockReturnValue({ upload: sb.upload })
  account.configured = true
  vi.stubGlobal('crypto', { randomUUID: () => 'uuid-1' })
})

describe('DepositDialog form checks', () => {
  it('cannot be submitted until the amount, the reference and a receipt are all given', () => {
    setup()
    expect(submit()).toBeDisabled()

    fill('Amount (UGX)', '50,000')
    expect(submit()).toBeDisabled()

    fill('Bank reference', 'TXN-001')
    expect(submit()).toBeDisabled()

    pick(proof())
    expect(submit()).toBeEnabled()
  })

  it('does not accept a reference that is only spaces', () => {
    setup()
    fillAll('50,000', '   ')
    expect(submit()).toBeDisabled()
  })

  it.each(['12.5', '0', '-500', 'abc', '1e3x'])('rejects the amount %s', (typed) => {
    setup()
    fillAll(typed)
    expect(screen.getByText('Enter a whole number of shillings.')).toBeInTheDocument()
    expect(submit()).toBeDisabled()
  })

  it('accepts commas and spaces typed into the amount', async () => {
    const { user } = setup()
    fillAll('1,250,000')
    await user.click(submit())
    await waitFor(() => expect(sb.rpc).toHaveBeenCalled())
    expect(sb.rpc).toHaveBeenCalledWith('submit_bank_deposit', expect.objectContaining({ _amount_ugx: 1_250_000 }))
  })

  it('refuses a file type the bucket does not take, and keeps Submit off', () => {
    setup()
    fill('Amount (UGX)', '50,000')
    fill('Bank reference', 'TXN-001')
    pick(proof('receipt.gif', 'image/gif'))
    expect(screen.getByText('Upload a JPG, PNG, WebP or PDF file.')).toBeInTheDocument()
    expect(submit()).toBeDisabled()
  })

  it('refuses a file over 10 MB, and accepts one of exactly 10 MB', () => {
    setup()
    fill('Amount (UGX)', '50,000')
    fill('Bank reference', 'TXN-001')

    const tooBig = proof('big.pdf')
    Object.defineProperty(tooBig, 'size', { value: 10 * MB + 1 })
    pick(tooBig)
    expect(screen.getByText('The file is larger than 10 MB.')).toBeInTheDocument()
    expect(submit()).toBeDisabled()

    const limit = proof('limit.pdf')
    Object.defineProperty(limit, 'size', { value: 10 * MB })
    pick(limit)
    expect(screen.queryByText('The file is larger than 10 MB.')).not.toBeInTheDocument()
    expect(submit()).toBeEnabled()
  })

  it('warns not to transfer when the deposit account has not been set up', () => {
    account.configured = false
    setup()
    expect(screen.getByText(/Do not transfer money until it is shown here/)).toBeInTheDocument()
    expect(screen.queryByText('Luba Trust Account')).not.toBeInTheDocument()
  })

  it('shows the account to pay into when it has been set up', () => {
    setup()
    expect(screen.getByText('Luba Trust Account')).toBeInTheDocument()
    expect(screen.getByText(/Stanbic · 9030001234567/)).toBeInTheDocument()
  })
})

describe('DepositDialog submission', () => {
  it('uploads the receipt, then records the deposit against that same file', async () => {
    const { user, onDone } = setup()
    fillAll('50,000', '  TXN-001  ')
    await user.click(submit())

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1))
    expect(sb.from).toHaveBeenCalledWith('deposit-proofs')
    // upsert is off on purpose: uploaded evidence is never overwritten.
    expect(sb.upload).toHaveBeenCalledWith('user-1/uuid-1-receipt.pdf', expect.any(File), {
      contentType: 'application/pdf', upsert: false,
    })
    expect(sb.rpc).toHaveBeenCalledWith('submit_bank_deposit', {
      _amount_ugx: 50_000, _bank_reference: 'TXN-001', _proof_path: 'user-1/uuid-1-receipt.pdf',
    })
  })

  it('puts the receipt in the investor’s own folder and strips unsafe characters from its name', async () => {
    const { user } = setup()
    fill('Amount (UGX)', '10,000')
    fill('Bank reference', 'TXN-002')
    pick(proof('my receipt (1)/../x.pdf'))
    await user.click(submit())

    await waitFor(() => expect(sb.upload).toHaveBeenCalled())
    const path = sb.upload.mock.calls[0][0] as string
    expect(path.startsWith('user-1/uuid-1-')).toBe(true)
    expect(path).not.toMatch(/[ ()]|\.\.\/|\/.*\//) // one slash only: user folder / file
    // Slashes become underscores, so the dots that remain cannot climb out of the folder.
    expect(path).toBe('user-1/uuid-1-my_receipt__1__.._x.pdf')
  })

  it('says the wallet is credited only after the team confirms, never at submission', async () => {
    const { user } = setup()
    fillAll('50,000')
    await user.click(submit())

    expect(await screen.findByText(/Your wallet is\s+credited once our team confirms the transfer/)).toBeInTheDocument()
    expect(screen.getByText(/UGX 50,000/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Submit' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('records nothing when the upload fails', async () => {
    sb.upload.mockResolvedValue({ error: { message: 'Bucket not found' } })
    const { user, onDone } = setup()
    fillAll()
    await user.click(submit())

    expect(await screen.findByText('Could not upload the proof of payment: Bucket not found')).toBeInTheDocument()
    expect(sb.rpc).not.toHaveBeenCalled()
    expect(onDone).not.toHaveBeenCalled()
    expect(submit()).toBeEnabled() // they can try again
  })

  it('shows the database’s refusal, such as a reference already used, and does not report success', async () => {
    sb.rpc.mockResolvedValue({ error: { message: 'That bank reference has already been used.' } })
    const { user, onDone } = setup()
    fillAll()
    await user.click(submit())

    expect(await screen.findByText('That bank reference has already been used.')).toBeInTheDocument()
    expect(onDone).not.toHaveBeenCalled()
    expect(screen.queryByText(/credited once our team confirms/)).not.toBeInTheDocument()
  })

  it('locks the form while it is sending, so a second tap cannot submit twice', async () => {
    let finish: (v: { error: null }) => void = () => {}
    sb.upload.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { user } = setup()
    fillAll()
    await user.click(submit())

    expect(submit()).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    await user.click(submit())
    expect(sb.upload).toHaveBeenCalledTimes(1)

    finish({ error: null })
    await waitFor(() => expect(sb.rpc).toHaveBeenCalledTimes(1))
  })
})