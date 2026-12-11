import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import type { BankDepositRequest, PayoutDestination, WalletLine, Withdrawal, WithdrawalSettings } from './types'

const HISTORY_LIMIT = 50

async function loadWalletData(userId: string) {
  // Admins can read every account, so always filter to the signed-in owner.
  const account = await supabase.from('money_accounts').select('id')
    .eq('account_type', 'investor_wallet').eq('owner_id', userId).maybeSingle()

  const [bal, reqs, hist, wd, set, dest] = await Promise.all([
    supabase.rpc('get_my_wallet_balance'),
    supabase.from('bank_deposit_requests')
      .select('id, amount_ugx, bank_reference, status, review_note, created_at')
      .eq('investor_id', userId).order('created_at', { ascending: false }).limit(20),
    account.data
      ? supabase.from('journal_lines')
          .select('id, debit, credit, journal_entries(entry_type, memo, created_at)')
          .eq('account_id', account.data.id).order('id', { ascending: false }).limit(HISTORY_LIMIT)
      : Promise.resolve({ data: [], error: account.error }),
    supabase.from('withdrawal_requests')
      .select('id, amount_ugx, fee_ugx, method, momo_network, momo_number, bank_name, bank_account_name, ' +
        'bank_account_number, status, needs_second_approval, first_approved_by, decision_note, payout_reference, created_at, decided_at')
      .eq('investor_id', userId).order('created_at', { ascending: false }).limit(20),
    supabase.from('platform_settings')
      .select('withdrawals_enabled, withdrawal_fee_ugx, withdrawal_min_ugx, withdrawal_max_ugx, ' +
        'payout_destination_cooldown_hours, payout_destination_max').maybeSingle(),
    supabase.from('payout_destinations')
      .select('id, method, momo_network, momo_number, bank_name, bank_account_name, bank_account_number, usable_from, created_at')
      .eq('investor_id', userId).is('removed_at', null).order('created_at', { ascending: true }),
  ])

  const firstError = [account, bal, reqs, hist, wd, set, dest].find((result) => result.error)?.error
  return {
    error: firstError?.message ?? null,
    balance: Number(bal.data ?? 0),
    requests: (reqs.data ?? []) as BankDepositRequest[],
    lines: (hist.data ?? []) as unknown as WalletLine[],
    withdrawals: (wd.data ?? []) as unknown as Withdrawal[],
    settings: (set.data ?? null) as WithdrawalSettings | null,
    destinations: (dest.data ?? []) as PayoutDestination[],
  }
}

/** Wallet balance, recent ledger lines, the user's deposit and withdrawal requests, saved payout destinations, and withdrawal limits. */
export function useWallet() {
  const { session } = useAuth()
  const userId = session?.user.id
  const [balance, setBalance] = useState(0)
  const [lines, setLines] = useState<WalletLine[]>([])
  const [requests, setRequests] = useState<BankDepositRequest[]>([])
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([])
  const [settings, setSettings] = useState<WithdrawalSettings | null>(null)
  const [destinations, setDestinations] = useState<PayoutDestination[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!userId) return
    const data = await loadWalletData(userId)
    setError(data.error)
    setBalance(data.balance)
    setRequests(data.requests)
    setLines(data.lines)
    setWithdrawals(data.withdrawals)
    setSettings(data.settings)
    setDestinations(data.destinations)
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
      setWithdrawals(data.withdrawals)
      setSettings(data.settings)
      setDestinations(data.destinations)
      setLoading(false)
    }

    void load()
    return () => { active = false }
  }, [userId])

  return { balance, lines, requests, withdrawals, settings, destinations, loading, error, reload }
}
