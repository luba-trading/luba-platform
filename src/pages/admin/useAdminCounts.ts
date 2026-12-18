import { useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'

/** Work waiting on admins, keyed by admin route. Zero or missing means nothing waiting. */
export type AdminCounts = Record<string, number>

async function fetchCounts(): Promise<AdminCounts> {
  const [k, w, q, c, rr, bb, bo, tr, dep, um, fp, fd, sl, enq] = await Promise.all([
    supabase.from('kyc_submissions').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('withdrawal_requests').select('id', { count: 'exact', head: true }).in('status', ['pending', 'approved']),
    supabase.rpc('list_quarantined_lots'),
    supabase.from('collection_requests').select('id', { count: 'exact', head: true }).in('status', ['requested', 'locked']),
    supabase.rpc('list_role_change_requests', { _pending_only: true }),
    supabase.rpc('list_buyback_queue'),
    supabase.from('bulk_purchase_offers').select('id', { count: 'exact', head: true }).in('status', ['pending', 'under_review', 'buyer_agreed']),
    supabase.from('hub_transfers').select('id', { count: 'exact', head: true }).eq('status', 'requested'),
    supabase.from('bank_deposit_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.rpc('list_unmatched_deposits'),
    supabase.rpc('list_farmer_payouts'),
    supabase.rpc('list_farmer_disbursement_requests'),
    supabase.rpc('list_stock_loss_requests'),
    supabase.rpc('count_new_contact_enquiries'),
  ])
  const payoutsOpen = (fp.data as { status?: string }[] | null)
    ?.filter((p) => p.status === 'requested' || p.status === 'approved').length ?? 0
  const disbursementsOpen = (fd.data as { status?: string }[] | null)
    ?.filter((d) => d.status === 'pending').length ?? 0
  return {
    '/admin/kyc': k.count ?? 0,
    '/admin/withdrawals': w.count ?? 0,
    '/admin/quarantine': q.data?.length ?? 0,
    '/admin/collections': c.count ?? 0,
    '/admin/roles': rr.data?.length ?? 0,
    // Only open requests: a quoted one is waiting on the investor, not on an admin.
    '/admin/buyback': (bb.data as { status?: string }[] | null)?.filter((r) => r.status === 'open').length ?? 0,
    '/admin/bulk-offers': bo.count ?? 0,
    '/admin/transfers': tr.count ?? 0,
    // Bank proofs to confirm, plus Mobile Money that matched no deposit and needs placing.
    '/admin/deposits': (dep.count ?? 0)
      + ((um.data as { status?: string }[] | null)?.filter((u) => u.status === 'open').length ?? 0),
    '/admin/farmers': payoutsOpen + disbursementsOpen,
    '/admin/stock-losses': (sl.data as { status?: string }[] | null)?.filter((r) => r.status === 'pending').length ?? 0,
    // Enquiries nobody has answered yet; the function returns a plain number.
    '/admin/enquiries': typeof enq.data === 'number' ? enq.data : 0,
  }
}

/**
 * Counts of work waiting on admins. Re-counts whenever `refreshKey` changes (the tab
 * bar passes the pathname), so a badge drops after a decision is made.
 */
export function useAdminCounts(refreshKey: string): AdminCounts {
  const [counts, setCounts] = useState<AdminCounts>({})
  useEffect(() => {
    let active = true
    void fetchCounts().then((c) => { if (active) setCounts(c) })
    return () => { active = false }
  }, [refreshKey])
  return counts
}
