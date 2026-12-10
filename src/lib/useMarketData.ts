import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { AvailableStock, CurrentPrice, HoldingBalance, Hub } from './types'

/** Prices, hubs, available stock and (if signed in) the user's holdings + wallet. */
export function useMarketData() {
  const [prices, setPrices] = useState<CurrentPrice[]>([])
  const [hubs, setHubs] = useState<Hub[]>([])
  const [stock, setStock] = useState<AvailableStock[]>([])
  const [holdings, setHoldings] = useState<HoldingBalance[]>([])
  const [wallet, setWallet] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    setError(null)
    const [p, h, s, hb, w] = await Promise.all([
      supabase.from('current_prices').select('*').eq('is_active', true).order('name'),
      supabase.from('hubs').select('id, code, name, district').eq('is_active', true).order('name'),
      supabase.rpc('get_available_stock'),
      supabase.from('holding_balances').select('*').gt('grams', 0),
      supabase.rpc('get_my_wallet_balance'),
    ])
    const firstError = [p, h, s, hb, w].find((r) => r.error)?.error
    if (firstError) setError(firstError.message)
    setPrices((p.data ?? []) as CurrentPrice[])
    setHubs((h.data ?? []) as Hub[])
    setStock((s.data ?? []) as AvailableStock[])
    setHoldings((hb.data ?? []) as HoldingBalance[])
    setWallet(Number(w.data ?? 0))
    setLoading(false)
  }, [])

  useEffect(() => { void reload() }, [reload])

  return { prices, hubs, stock, holdings, wallet, loading, error, reload }
}
