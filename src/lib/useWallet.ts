import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import type { BankDepositRequest, WalletLine } from './types'

const HISTORY_LIMIT = 50

async function loadWalletData(userId: string) {
  // Admins can read every account, so always filter to the signed-in owner.
  const account = await supabase.from('money_accounts').select('id')
    .eq('account_type', 'investor_wallet').eq('owner_id', userId).maybeSingle()

  const [bal, reqs, hist] = await Promise.all([
    supabase.rpc('get_my_wallet_balance'),
    supabase.from('bank_deposit_requests')
      .select('id, amount_ugx, bank_reference, status, review_note, created_at')
      .eq('investor_id', userId).order('created_at', { ascending: false }).limit(20),
    account.data
      ? supabase.from('journal_lines')
          .select('id, debit, credit, journal_entries(entry_type, memo, created_at)')
          .eq('account_id', account.data.id).order('id', { ascending: false }).limit(HISTORY_LIMIT)
      : Promise.resolve({ data: [], error: account.error }),
  ])

  const firstError = [account, bal, reqs, hist].find((result) => result.error)?.error
  return {
    error: firstError?.message ?? null,
    balance: Number(bal.data ?? 0),
    requests: (reqs.data ?? []) as BankDepositRequest[],
    lines: (hist.data ?? []) as unknown as WalletLine[],
  }
}

/** Wallet balance, recent ledger lines and the user's bank deposit requests. */
export function useWallet() {
  const { session } = useAuth()
  const userId = session?.user.id
  const [balance, setBalance] = useState(0)
  const [lines, setLines] = useState<WalletLine[]>([])
  const [requests, setRequests] = useState<BankDepositRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!userId) return
    const data = await loadWalletData(userId)
    setError(data.error)
    setBalance(data.balance)
    setRequests(data.requests)
    setLines(data.lines)
    setLoading(false)
  }, [userId])

  useEffect(() => {
    if (!userId) return
    let active = true

    const load = async () => {
      const data = await loadWalletData(userId)
      if (!active) return
      setError(data.error)
      setBalance(data.balance)
      setRequests(data.requests)
      setLines(data.lines)
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [userId])

  return { balance, lines, requests, loading, error, reload }
}
