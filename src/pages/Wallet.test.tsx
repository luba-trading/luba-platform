import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BankDepositRequest, JournalEntryType, PayoutDestination, WalletLine, Withdrawal, WithdrawalSettings,
} from '../lib/types'

type Result = { data?: unknown; error: { message: string } | null }

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../lib/supabase', () => ({ supabase: { rpc } }))

type WalletState = {
  balance: number; lines: WalletLine[]; requests: BankDepositRequest[]; withdrawals: Withdrawal[]
  settings: WithdrawalSettings | null; destinations: PayoutDestination[]
  loading: boolean; error: string | null; reload: () => Promise<void>
}
const wallet = vi.hoisted(() => ({ value: {} as unknown }))
vi.mock('../lib/useWallet', () => ({ useWallet: () => wallet.value }))

const auth = vi.hoisted(() => ({ kyc: 'approved' as string }))
vi.mock('../auth/AuthProvider', () => ({ useAuth: () => ({ profile: { kyc_status: auth.kyc } }) }))

// The three dialogs have their own tests or stand on their own; here only the wiring matters.
vi.mock('./DepositDialog', () => ({
  default: ({ onClose, onDone }: { onClose: () => void; onDone: () => void }) => (
    <div role="dialog" aria-label="deposit"><button onClick={onDone}>deposit done</button><button onClick={onClose}>deposit close</button></div>
  ),
}))
vi.mock('./MomoDeposits', () => ({ default: () => null }))
vi.mock('./MomoDepositDialog', () => ({
  default: ({ onClose, onDone }: { onClose: () => void; onDone: () => void }) => (
    <div role="dialog" aria-label="momo deposit"><button onClick={onDone}>momo done</button><button onClick={onClose}>momo close</button></div>
  ),
}))
const flags = vi.hoisted(() => ({ momo: false }))
vi.mock('../lib/depositInstructions', () => ({
  get momoDepositsEnabled() { return flags.momo },
}))
vi.mock('./WithdrawDialog', () => ({
  default: (p: { balance: number; settings: WithdrawalSettings; destinations: PayoutDestination[]; onAddDestination: () => void; onClose: () => void; onDone: () => void }) => (
    <div role="dialog" aria-label="withdraw">
      <span>withdraw balance {p.balance}, fee {p.settings.withdrawal_fee_ugx}, {p.destinations.length} destinations</span>
      <button onClick={p.onAddDestination}>withdraw add destination</button>
      <button onClick={p.onDone}>withdraw done</button><button onClick={p.onClose}>withdraw close</button>
    </div>
  ),
}))
vi.mock('./AddDestinationDialog', () => ({
  default: (p: { cooldownHours: number; onClose: () => void; onDone: () => void }) => (
    <div role="dialog" aria-label="add destination">
      <span>cooldown {p.cooldownHours}h</span>
      <button onClick={p.onDone}>destination done</button><button onClick={p.onClose}>destination close</button>
    </div>
  ),
}))

const { default: Wallet } = await import('./Wallet')

const settings = (over: Partial<WithdrawalSettings> = {}): WithdrawalSettings => ({
  withdrawals_enabled: true, withdrawal_fee_ugx: 500, withdrawal_min_ugx: 5_000,
  withdrawal_max_ugx: 5_000_000, payout_destination_cooldown_hours: 24, payout_destination_max: 5, ...over,
})

const destination = (over: Partial<PayoutDestination> = {}): PayoutDestination => ({
  id: 'dest-1', method: 'mobile_money', momo_network: 'MTN', momo_number: '256772123456',
  bank_name: null, bank_account_name: null, bank_account_number: null,
  usable_from: new Date(Date.now() - 3_600_000).toISOString(), created_at: '2026-12-01T08:00:00Z', ...over,
})

const withdrawal = (over: Partial<Withdrawal> = {}): Withdrawal => ({
  id: 'wd-1', amount_ugx: 20_000, fee_ugx: 500, method: 'mobile_money', momo_network: 'MTN', momo_number: '256772123456',
  bank_name: null, bank_account_name: null, bank_account_number: null, status: 'pending',
  needs_second_approval: false, first_approved_by: null, decision_note: null, payout_reference: null,
  created_at: '2026-12-10T08:00:00Z', decided_at: null, ...over,
} as Withdrawal)

const deposit = (over: Partial<BankDepositRequest> = {}): BankDepositRequest => ({
  id: 'dep-1', amount_ugx: 50_000, bank_reference: 'TXN-001', status: 'pending', review_note: null,
  created_at: '2026-12-09T08:00:00Z', ...over,
})

const line = (id: number, credit: number, debit: number, entry: { entry_type: JournalEntryType; memo?: string | null } | null): WalletLine => ({
  id, credit, debit,
  journal_entries: entry && { entry_type: entry.entry_type, memo: entry.memo ?? null, created_at: '2026-12-08T09:00:00Z' },
} as WalletLine)

const reload = vi.fn()

function show(over: Partial<WalletState> = {}) {
  wallet.value = {
    balance: 100_000, lines: [], requests: [], withdrawals: [], settings: settings(), destinations: [],
    loading: false, error: null, reload, ...over,
  }
}

const refuse = (message: string): Result => ({ data: null, error: { message } })

function setup(over: Partial<WalletState> = {}) {
  show(over)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(<MemoryRouter><Wallet /></MemoryRouter>)
  return user
}

const withdrawButton = () => screen.getByRole('button', { name: 'Withdraw' })

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null })
  reload.mockReset().mockResolvedValue(undefined)
  auth.kyc = 'approved'
  flags.momo = false
})

describe('The balance and who may withdraw', () => {
  it('shows the balance', () => {
    setup({ balance: 1_234_567 })
    expect(screen.getByText('UGX 1,234,567')).toBeInTheDocument()
  })

  it('shows a load error', () => {
    setup({ error: 'permission denied' })
    expect(screen.getByText('permission denied')).toBeInTheDocument()
  })

  it('shows progress while loading, and no “no transactions” claim yet', () => {
    setup({ loading: true })
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    expect(screen.queryByText('No transactions yet.')).not.toBeInTheDocument()
  })

  it('allows a withdrawal for a verified investor with more than the fee', () => {
    setup()
    expect(withdrawButton()).toBeEnabled()
    expect(screen.queryByText(/Withdrawals open once/)).not.toBeInTheDocument()
  })

  it.each([['none'], ['pending'], ['rejected']])('keeps Withdraw off until identity is verified (kyc %s)', (kyc) => {
    auth.kyc = kyc
    setup()
    expect(withdrawButton()).toBeDisabled()
    expect(screen.getByText('Withdrawals open once your identity is verified.')).toBeInTheDocument()
  })

  it('keeps Withdraw off, and says so, while withdrawals are paused', () => {
    setup({ settings: settings({ withdrawals_enabled: false }) })
    expect(withdrawButton()).toBeDisabled()
    expect(screen.getByText('Withdrawals are paused for now.')).toBeInTheDocument()
  })

  it('needs more than the fee: a balance equal to the fee cannot withdraw, one shilling more can', () => {
    setup({ balance: 500 })
    expect(withdrawButton()).toBeDisabled()
  })

  it('allows a withdrawal when the balance is one shilling above the fee', () => {
    setup({ balance: 501 })
    expect(withdrawButton()).toBeEnabled()
  })

  it('keeps Withdraw off when the limits have not loaded', () => {
    setup({ settings: null })
    expect(withdrawButton()).toBeDisabled()
  })
})

describe('The dialogs', () => {
  it('opens the deposit dialog, reloads when a deposit is recorded, and closes', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Add money' }))
    await user.click(screen.getByRole('button', { name: 'deposit done' }))
    expect(reload).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('button', { name: 'deposit close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('opens the withdraw dialog with the balance, the limits and the saved destinations', async () => {
    const user = setup({ balance: 80_000, destinations: [destination(), destination({ id: 'dest-2' })] })
    await user.click(withdrawButton())
    expect(screen.getByText('withdraw balance 80000, fee 500, 2 destinations')).toBeInTheDocument()
  })

  it('reloads after a withdrawal is requested, so the balance and the list change', async () => {
    const user = setup()
    await user.click(withdrawButton())
    await user.click(screen.getByRole('button', { name: 'withdraw done' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('lets the withdraw dialog send the investor to add a destination, with the cooldown from the settings', async () => {
    const user = setup({ settings: settings({ payout_destination_cooldown_hours: 48 }) })
    await user.click(withdrawButton())
    await user.click(screen.getByRole('button', { name: 'withdraw add destination' }))
    expect(screen.getByText('cooldown 48h')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'destination done' }))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe('Payout destinations', () => {
  it('is not shown until identity is verified', () => {
    auth.kyc = 'pending'
    setup({ destinations: [destination()] })
    expect(screen.queryByText('Payout destinations')).not.toBeInTheDocument()
  })

  it('says that nothing is saved, and that withdrawals go only to saved destinations', () => {
    setup()
    expect(screen.getByText(/None saved yet. Withdrawals are paid only to a destination you have saved here./)).toBeInTheDocument()
  })

  it('cannot add a destination until the settings have loaded', () => {
    setup({ settings: null })
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('lists a saved destination readably', () => {
    setup({ destinations: [
      destination(),
      destination({ id: 'dest-2', method: 'bank', momo_network: null, momo_number: null, bank_name: 'Stanbic', bank_account_name: 'Aelle Okello', bank_account_number: '9030001234567' }),
    ] })
    expect(screen.getByText('MTN Mobile Money · 0772 123 456')).toBeInTheDocument()
    expect(screen.getByText('Stanbic · Aelle Okello · 9030001234567')).toBeInTheDocument()
  })

  it('says when a new destination can first be used, and says nothing for one that already can', () => {
    setup({ destinations: [
      destination({ id: 'ready' }),
      destination({ id: 'new', momo_number: '256701000000', usable_from: new Date(Date.now() + 86_400_000).toISOString() }),
    ] })
    expect(screen.getAllByText(/Can be used from/)).toHaveLength(1)
  })

  it('removes a destination by id and reloads', async () => {
    const user = setup({ destinations: [destination(), destination({ id: 'dest-2', momo_number: '256701000000' })] })
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[1])
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(rpc.mock.calls).toEqual([['remove_payout_destination', { _destination_id: 'dest-2' }]])
  })

  it('shows the database’s refusal, and still reloads so the list is true', async () => {
    rpc.mockResolvedValue(refuse('That destination has a withdrawal in progress.'))
    const user = setup({ destinations: [destination()] })
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('That destination has a withdrawal in progress.')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('clears an old refusal when the next removal is tried', async () => {
    rpc.mockResolvedValueOnce(refuse('First problem.')).mockResolvedValueOnce({ data: null, error: null })
    const user = setup({ destinations: [destination()] })
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('First problem.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.queryByText('First problem.')).not.toBeInTheDocument())
  })
})

describe('Withdrawals in progress', () => {
  it('hides paid and cancelled withdrawals, which are in Transactions or were the investor’s own choice', () => {
    setup({ withdrawals: [withdrawal({ id: 'a', status: 'paid' }), withdrawal({ id: 'b', status: 'cancelled' })] })
    expect(screen.queryByText('Your withdrawals')).not.toBeInTheDocument()
  })

  it('shows a waiting request with its amount, destination and a way to cancel it', () => {
    setup({ withdrawals: [withdrawal()] })
    expect(screen.getByText('Your withdrawals')).toBeInTheDocument()
    expect(screen.getByText('UGX 20,000')).toBeInTheDocument()
    expect(screen.getByText(/MTN Mobile Money · 0772 123 456/)).toBeInTheDocument()
    expect(screen.getByText('Awaiting approval')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeInTheDocument()
  })

  it('offers no cancel once it has been approved, because the payout has started', () => {
    setup({ withdrawals: [withdrawal({ status: 'approved' })] })
    expect(screen.getByText('Being paid out')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
  })

  it.each([
    ['rejected', 'Not approved'],
    ['failed', 'Payout failed'],
  ] as const)('tells the investor a %s withdrawal’s reason and that the money is back', (status, chip) => {
    setup({ withdrawals: [withdrawal({ status, decision_note: 'The account name did not match.' })] })
    expect(screen.getByText(chip)).toBeInTheDocument()
    expect(screen.getByText('The account name did not match. The money is back in your wallet.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel request' })).not.toBeInTheDocument()
  })

  it('does not claim the money is back when there is no note to say so', () => {
    setup({ withdrawals: [withdrawal({ status: 'rejected', decision_note: null })] })
    expect(screen.queryByText(/The money is back in your wallet/)).not.toBeInTheDocument()
  })

  it('does not show a reason on a request that has not been decided', () => {
    setup({ withdrawals: [withdrawal({ status: 'pending', decision_note: 'Stale note' })] })
    expect(screen.queryByText(/Stale note/)).not.toBeInTheDocument()
  })

  it('cancels that request by id, then reloads so the money shows as back', async () => {
    const user = setup({ withdrawals: [withdrawal({ id: 'wd-1' }), withdrawal({ id: 'wd-2' })] })
    await user.click(screen.getAllByRole('button', { name: 'Cancel request' })[1])
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(rpc.mock.calls).toEqual([['cancel_withdrawal', { _request_id: 'wd-2' }]])
  })

  it('shows the refusal when the payout has already started, and still reloads to show the real state', async () => {
    rpc.mockResolvedValue(refuse('This withdrawal has already been approved.'))
    const user = setup({ withdrawals: [withdrawal()] })
    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(await screen.findByText('This withdrawal has already been approved.')).toBeInTheDocument()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('clears an old refusal when another cancellation is tried', async () => {
    rpc.mockResolvedValueOnce(refuse('First problem.')).mockResolvedValueOnce({ data: null, error: null })
    const user = setup({ withdrawals: [withdrawal()] })
    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    expect(await screen.findByText('First problem.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel request' }))
    await waitFor(() => expect(screen.queryByText('First problem.')).not.toBeInTheDocument())
  })
})

describe('Deposit requests', () => {
  it('shows requests that are not yet credited, with their reference and state', () => {
    setup({ requests: [deposit(), deposit({ id: 'dep-2', bank_reference: 'TXN-002', status: 'rejected', review_note: 'Amount did not match the receipt.' })] })
    expect(screen.getByText('Your deposit requests')).toBeInTheDocument()
    expect(screen.getByText(/Ref TXN-001/)).toBeInTheDocument()
    expect(screen.getByText('Awaiting confirmation')).toBeInTheDocument()
    expect(screen.getByText('Not accepted')).toBeInTheDocument()
    expect(screen.getByText('Amount did not match the receipt.')).toBeInTheDocument()
  })

  it('leaves out an approved deposit, which is already in the balance and Transactions', () => {
    setup({ requests: [deposit({ status: 'approved' })] })
    expect(screen.queryByText('Your deposit requests')).not.toBeInTheDocument()
  })

  it('shows a review note only when the deposit was rejected', () => {
    setup({ requests: [deposit({ status: 'pending', review_note: 'Internal remark' })] })
    expect(screen.queryByText('Internal remark')).not.toBeInTheDocument()
  })
})

describe('Transactions', () => {
  it('says so when there are none', () => {
    setup()
    expect(screen.getByText('No transactions yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All receipts' })).toHaveAttribute('href', '/receipts')
  })

  it('shows money in as plus and money out as minus, using the net of credit and debit', () => {
    setup({ lines: [
      line(3, 50_000, 0, { entry_type: 'deposit' }),
      line(2, 0, 20_500, { entry_type: 'withdrawal', memo: 'MTN 0772 123 456' }),
      line(1, 0, 0, { entry_type: 'adjustment' }),
    ] })
    expect(screen.getByText('+UGX 50,000')).toBeInTheDocument()
    expect(screen.getByText('−UGX 20,500')).toBeInTheDocument() // a true minus sign, not a hyphen
    expect(screen.getByText('+UGX 0')).toBeInTheDocument()
    expect(screen.getByText(/· MTN 0772 123 456/)).toBeInTheDocument()
  })

  it('keeps a mixed line to its net amount', () => {
    setup({ lines: [line(1, 1_000, 3_500, { entry_type: 'trade_buy' })] })
    expect(screen.getByText('−UGX 2,500')).toBeInTheDocument()
  })

  it.each<[JournalEntryType, string]>([
    ['deposit', 'Deposit'], ['withdrawal', 'Withdrawal'], ['trade_buy', 'Bought produce'], ['trade_sell', 'Sold produce'],
    ['fee', 'Fee'], ['farmer_cashout', 'Cash-out'], ['adjustment', 'Adjustment'], ['reversal', 'Reversal'],
    ['storage_charge', 'Storage charge'],
  ])('labels a %s entry as “%s”', (type, label) => {
    setup({ lines: [line(1, 100, 0, { entry_type: type })] })
    const row = screen.getByText('+UGX 100').parentElement!
    expect(within(row).getByText(label)).toBeInTheDocument()
  })

  it('shows a line whose journal entry could not be read as a plain transaction', () => {
    setup({ lines: [line(1, 100, 0, null)] })
    expect(screen.getByText('Transaction')).toBeInTheDocument()
    expect(screen.getByText('+UGX 100')).toBeInTheDocument()
  })
})

describe('Choosing how to add money', () => {
  it('opens the bank dialog straight away while Mobile Money is off', async () => {
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Add money' }))
    expect(screen.getByRole('dialog', { name: 'deposit' })).toBeInTheDocument()
  })

  it('offers both methods once Mobile Money is on', async () => {
    flags.momo = true
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Add money' }))
    await user.click(screen.getByRole('button', { name: 'Mobile Money' }))
    expect(screen.getByRole('dialog', { name: 'momo deposit' })).toBeInTheDocument()
  })

  it('still reaches the bank dialog when Mobile Money is on', async () => {
    flags.momo = true
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Add money' }))
    await user.click(screen.getByRole('button', { name: 'Bank transfer' }))
    expect(screen.getByRole('dialog', { name: 'deposit' })).toBeInTheDocument()
  })

  it('reloads the wallet when a Mobile Money deposit is started', async () => {
    flags.momo = true
    const user = setup()
    await user.click(screen.getByRole('button', { name: 'Add money' }))
    await user.click(screen.getByRole('button', { name: 'Mobile Money' }))
    await user.click(screen.getByRole('button', { name: 'momo done' }))
    expect(reload).toHaveBeenCalled()
  })
})
