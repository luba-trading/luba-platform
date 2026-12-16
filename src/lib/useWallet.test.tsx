import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Result = { data?: unknown; error: { message: string } | null }
type Step = [method: string, args: unknown[]]

const sb = vi.hoisted(() => ({
  rpc: vi.fn(),
  tables: {} as Record<string, Result>,
  log: [] as { table: string; steps: Step[] }[],
}))

/** Records every call chained on a table, and resolves to what the test set for that table. */
function query(table: string) {
  const entry = { table, steps: [] as Step[] }
  sb.log.push(entry)
  const chain: Record<string, unknown> = {}
  const result = () => sb.tables[table] ?? { data: [], error: null }
  for (const m of ['select', 'eq', 'is', 'order', 'limit']) {
    chain[m] = (...args: unknown[]) => { entry.steps.push([m, args]); return chain }
  }
  chain.maybeSingle = () => { entry.steps.push(['maybeSingle', []]); return Promise.resolve(result()) }
  chain.then = (resolve: (r: Result) => unknown) => resolve(result())
  return chain
}
vi.mock('./supabase', () => ({ supabase: { rpc: sb.rpc, from: (t: string) => query(t) } }))

const auth = vi.hoisted(() => ({ userId: 'inv-1' as string | undefined }))
vi.mock('../auth/AuthProvider', () => ({
  useAuth: () => ({ session: auth.userId ? { user: { id: auth.userId } } : null }),
}))

const { useWallet } = await import('./useWallet')

const queriesOn = (table: string) => sb.log.filter((q) => q.table === table)
const stepsOf = (table: string) => queriesOn(table)[0]?.steps ?? []
const has = (table: string, method: string, ...args: unknown[]) =>
  stepsOf(table).some(([m, a]) => m === method && JSON.stringify(a) === JSON.stringify(args))

async function load() {
  const hook = renderHook(() => useWallet())
  await waitFor(() => expect(hook.result.current.loading).toBe(false))
  return hook
}

beforeEach(() => {
  sb.log.length = 0
  sb.tables = {
    money_accounts: { data: { id: 'acct-1' }, error: null },
    bank_deposit_requests: { data: [], error: null },
    journal_lines: { data: [], error: null },
    withdrawal_requests: { data: [], error: null },
    platform_settings: { data: null, error: null },
    payout_destinations: { data: [], error: null },
  }
  sb.rpc.mockReset().mockResolvedValue({ data: 75_000, error: null })
  auth.userId = 'inv-1'
})

describe('useWallet', () => {
  it('returns the balance from the database as a number', async () => {
    sb.rpc.mockResolvedValue({ data: '123456', error: null }) // bigint can arrive as a string
    const { result } = await load()
    expect(sb.rpc).toHaveBeenCalledWith('get_my_wallet_balance')
    expect(result.current.balance).toBe(123_456)
  })

  it('shows a zero balance, not a blank or NaN, when none is returned', async () => {
    sb.rpc.mockResolvedValue({ data: null, error: null })
    const { result } = await load()
    expect(result.current.balance).toBe(0)
  })

  it('loads only the signed-in investor’s own records, because admins can read everyone’s', async () => {
    await load()
    expect(has('money_accounts', 'eq', 'account_type', 'investor_wallet')).toBe(true)
    expect(has('money_accounts', 'eq', 'owner_id', 'inv-1')).toBe(true)
    expect(has('bank_deposit_requests', 'eq', 'investor_id', 'inv-1')).toBe(true)
    expect(has('withdrawal_requests', 'eq', 'investor_id', 'inv-1')).toBe(true)
    expect(has('payout_destinations', 'eq', 'investor_id', 'inv-1')).toBe(true)
  })

  it('reads the transaction history from that wallet account only, newest first', async () => {
    await load()
    expect(has('journal_lines', 'eq', 'account_id', 'acct-1')).toBe(true)
    expect(has('journal_lines', 'order', 'id', { ascending: false })).toBe(true)
    expect(has('journal_lines', 'limit', 50)).toBe(true)
  })

  it('does not read any ledger lines when the investor has no wallet account yet', async () => {
    sb.tables.money_accounts = { data: null, error: null }
    const { result } = await load()
    expect(queriesOn('journal_lines')).toHaveLength(0)
    expect(result.current.lines).toEqual([])
  })

  it('leaves out destinations the investor has removed', async () => {
    await load()
    expect(has('payout_destinations', 'is', 'removed_at', null)).toBe(true)
  })

  it('hands back each list as the database returned it', async () => {
    sb.tables.bank_deposit_requests = { data: [{ id: 'd1' }], error: null }
    sb.tables.journal_lines = { data: [{ id: 7 }], error: null }
    sb.tables.withdrawal_requests = { data: [{ id: 'w1' }], error: null }
    sb.tables.payout_destinations = { data: [{ id: 'p1' }], error: null }
    sb.tables.platform_settings = { data: { withdrawals_enabled: true }, error: null }
    const { result } = await load()
    expect(result.current.requests).toEqual([{ id: 'd1' }])
    expect(result.current.lines).toEqual([{ id: 7 }])
    expect(result.current.withdrawals).toEqual([{ id: 'w1' }])
    expect(result.current.destinations).toEqual([{ id: 'p1' }])
    expect(result.current.settings).toEqual({ withdrawals_enabled: true })
    expect(result.current.error).toBeNull()
  })

  it('has no settings, rather than made-up ones, when they cannot be read', async () => {
    sb.tables.platform_settings = { data: null, error: { message: 'denied' } }
    const { result } = await load()
    expect(result.current.settings).toBeNull()
    expect(result.current.error).toBe('denied')
  })

  it.each([
    ['the balance', () => sb.rpc.mockResolvedValue({ data: null, error: { message: 'balance failed' } }), 'balance failed'],
    ['the wallet account', () => { sb.tables.money_accounts = { data: null, error: { message: 'account failed' } } }, 'account failed'],
    ['the history', () => { sb.tables.journal_lines = { data: null, error: { message: 'history failed' } } }, 'history failed'],
    ['the withdrawals', () => { sb.tables.withdrawal_requests = { data: null, error: { message: 'withdrawals failed' } } }, 'withdrawals failed'],
  ])('reports an error reading %s', async (_what, arrange, message) => {
    arrange()
    const { result } = await load()
    expect(result.current.error).toBe(message)
  })

  it('does not query anything while nobody is signed in', async () => {
    auth.userId = undefined
    const { result } = renderHook(() => useWallet())
    await act(async () => { await Promise.resolve() })
    expect(sb.log).toHaveLength(0)
    expect(sb.rpc).not.toHaveBeenCalled()
    expect(result.current.loading).toBe(true)
  })

  it('reload fetches the balance again, which is how a cancelled withdrawal shows the money back', async () => {
    const { result } = await load()
    expect(result.current.balance).toBe(75_000)

    sb.rpc.mockResolvedValue({ data: 95_500, error: null })
    await act(async () => { await result.current.reload() })
    expect(result.current.balance).toBe(95_500)
  })

  it('clears an earlier error when a reload succeeds', async () => {
    sb.tables.withdrawal_requests = { data: null, error: { message: 'temporary' } }
    const { result } = await load()
    expect(result.current.error).toBe('temporary')

    sb.tables.withdrawal_requests = { data: [], error: null }
    await act(async () => { await result.current.reload() })
    expect(result.current.error).toBeNull()
  })
})
