import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { AvailableStock, CurrentPrice, HoldingBalance, Hub } from './types'

async function loadMarketData() {
  const [p, h, s, hb, w] = await Promise.all([
    supabase.from('current_prices').select('*').eq('is_active', true).order('name'),
    supabase.from('hubs').select('id, code, name, district').eq('is_active', true).order('name'),
    supabase.rpc('get_available_stock'),
    supabase.from('holding_balances').select('*').gt('grams', 0),
    supabase.rpc('get_my_wallet_balance'),
  ])
  const firstError = [p, h, s, hb, w].find((result) => result.error)?.error
  return {
    error: firstError?.message ?? null,
    prices: (p.data ?? []) as CurrentPrice[],
    hubs: (h.data ?? []) as Hub[],
    stock: (s.data ?? []) as AvailableStock[],
    holdings: (hb.data ?? []) as HoldingBalance[],
    wallet: Number(w.data ?? 0),
  }
}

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
    const data = await loadMarketData()
    setError(data.error)
    setPrices(data.prices)
    setHubs(data.hubs)
    setStock(data.stock)
    setHoldings(data.holdings)
    setWallet(data.wallet)
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      const data = await loadMarketData()
      if (!active) return
      setError(data.error)
      setPrices(data.prices)
      setHubs(data.hubs)
      setStock(data.stock)
      setHoldings(data.holdings)
      setWallet(data.wallet)
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [])

  return { prices, hubs, stock, holdings, wallet, loading, error, reload }
}
