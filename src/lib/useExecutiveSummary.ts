import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import type { ExecutiveSummaryRow } from './types'

const isoDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * The platform's executive summary for the last `days` days, for the admin and auditor
 * overviews. Read-only; the database refuses anyone who is not admin or auditor.
 */
export function useExecutiveSummary(days: number) {
  const [summary, setSummary] = useState<ExecutiveSummaryRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const to = new Date()
    const from = new Date(to.getTime() - (days - 1) * 86_400_000)
    void supabase.rpc('report_executive_summary', { _from: isoDay(from), _to: isoDay(to) })
      .then(({ data, error: e }) => {
        if (!active) return
        setError(e?.message ?? null)
        setSummary(((data ?? []) as ExecutiveSummaryRow[])[0] ?? null)
        setLoading(false)
      })
    return () => { active = false }
  }, [days])

  return { summary, loading, error }
}
