import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from '../auth/AuthProvider'
import type { StatementMoneyRow, StatementStockRow, StatementSummary } from './types'

/** `2026-12` for a Date, in Kampala — the month the statement covers. */
export const monthKey = (d: Date) =>
  new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', timeZone: 'Africa/Kampala' })
    .format(d)

/** First day of the month, which is what the statement functions take. */
const monthStart = (key: string) => `${key}-01`

async function loadStatement(month: string) {
  const _month = monthStart(month)
  const [m, s, sum] = await Promise.all([
    supabase.rpc('get_statement_money', { _month }),
    supabase.rpc('get_statement_stock', { _month }),
    supabase.rpc('get_statement_summary', { _month }),
  ])
  const firstError = [m, s, sum].find((r) => r.error)?.error
  return {
    error: firstError?.message ?? null,
    money: (m.data ?? []) as unknown as StatementMoneyRow[],
    stock: (s.data ?? []) as unknown as StatementStockRow[],
    summary: ((sum.data ?? []) as unknown as StatementSummary[])[0] ?? null,
  }
}

/** Everything a monthly statement needs, in one shot, for one month. */
export function useStatement(month: string) {
  const userId = useAuth().session?.user.id
  const [money, setMoney] = useState<StatementMoneyRow[]>([])
  const [stock, setStock] = useState<StatementStockRow[]>([])
  const [summary, setSummary] = useState<StatementSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadStatement>>) => {
    setError(d.error)
    setMoney(d.money)
    setStock(d.stock)
    setSummary(d.summary)
    setLoading(false)
  }

  const reload = useCallback(async () => {
    if (!userId) return
    apply(await loadStatement(month))
  }, [userId, month])

  useEffect(() => {
    if (!userId) return
    let active = true
    void loadStatement(month).then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [userId, month])

  return { money, stock, summary, loading, error, reload }
}
