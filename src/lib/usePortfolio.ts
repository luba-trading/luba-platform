import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import type { PortfolioRow, Receipt } from './types'

const RECEIPTS_LIMIT = 100

async function loadPortfolio() {
  const { data, error } = await supabase.rpc('get_investor_portfolio')
  return { error: error?.message ?? null, rows: (data ?? []) as unknown as PortfolioRow[] }
}

async function loadReceipts(limit: number) {
  const { data, error } = await supabase.rpc('get_my_receipts', { _limit: limit })
  return { error: error?.message ?? null, rows: (data ?? []) as unknown as Receipt[] }
}

/**
 * The investor's holdings measured against what they cost: cost basis, market
 * value, realised and unrealised P&L, and storage charged. Everything on this
 * screen comes from one RPC so the numbers cannot disagree with each other.
 */
export function usePortfolio() {
  const userId = useAuth().session?.user.id
  const [rows, setRows] = useState<PortfolioRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadPortfolio>>) => {
    setError(d.error)
    setRows(d.rows)
    setLoading(false)
  }

  const reload = useCallback(async () => {
    if (!userId) return
    apply(await loadPortfolio())
  }, [userId])

  useEffect(() => {
    if (!userId) return
    let active = true
    void loadPortfolio().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [userId])

  return { rows, loading, error, reload }
}

/** One line per money movement, newest first, each with the reference the investor can quote. */
export function useReceipts(limit = RECEIPTS_LIMIT) {
  const userId = useAuth().session?.user.id
  const [rows, setRows] = useState<Receipt[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadReceipts>>) => {
    setError(d.error)
    setRows(d.rows)
    setLoading(false)
  }

  const reload = useCallback(async () => {
    if (!userId) return
    apply(await loadReceipts(limit))
  }, [userId, limit])

  useEffect(() => {
    if (!userId) return
    let active = true
    void loadReceipts(limit).then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [userId, limit])

  return { rows, loading, error, reload }
}
