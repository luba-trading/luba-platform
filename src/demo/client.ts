/**
 * A stand-in for the Supabase client, used only by `npm run demo`.
 *
 * It implements the handful of methods the app actually calls — `from(table)`
 * with `.select/.eq/.ne/.is/.in/.gt/.order/.limit/.maybeSingle`, and `.rpc(name)` — over
 * the fixtures in fixtures.ts. Queries resolve asynchronously like the real
 * client, so loading states and effects behave the same way they do in
 * production. Anything not modelled here returns an empty result rather than
 * pretending to succeed.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import * as f from './fixtures'
import type { TradeQuote } from '../lib/types'

type Row = Record<string, unknown>

/**
 * Who the demo is signed in as. The investor screens and the hub and admin screens are for
 * different people, so the demo shows one at a time: `?as=investor` (the default) or
 * `?as=staff`. The choice is kept for the browser tab, so clicking around keeps it.
 */
export type DemoPersona = 'investor' | 'staff'

function demoPersona(): DemoPersona {
  try {
    const asked = new URLSearchParams(window.location.search).get('as')
    if (asked === 'investor' || asked === 'staff') window.sessionStorage.setItem('luba_demo_as', asked)
    return window.sessionStorage.getItem('luba_demo_as') === 'staff' ? 'staff' : 'investor'
  } catch {
    return 'investor'
  }
}

const PERSONA = demoPersona()
console.info(
  PERSONA === 'investor'
    ? 'Luba demo: viewing as an investor. Add ?as=staff to the address to see the hub and admin screens.'
    : 'Luba demo: viewing as staff (hub manager and admin). Add ?as=investor to the address to see the investor screens.',
)

const TABLES: Record<string, Row[]> = {
  profiles: [f.profile],
  user_roles: PERSONA === 'staff' ? f.staffRoles : f.investorRoles,
  hubs: f.hubs,
  hub_managers: PERSONA === 'staff' ? f.hubManagers : [],
  commodities: f.commodities.map((row) => ({ ...row, is_active: true })),
  current_prices: f.prices,
  site_content: [{ content: {} }],
  holding_balances: f.holdings,
  money_accounts: [{ id: 'acct-1', account_type: 'investor_wallet', owner_id: f.ME }],
  bank_deposit_requests: f.depositRequests as Row[],
  journal_lines: f.journalLines as unknown as Row[],
  withdrawal_requests: f.withdrawalRequests as Row[],
  platform_settings: [f.platformSettings],
  payout_destinations: f.payoutDestinations as unknown as Row[],
  collection_requests: f.collectionRequests as unknown as Row[],
  lot_cost_balances: [],
}

/** Deterministic, so a reload in the demo shows the same numbers. */
let sequence = 100

function quoteId() { sequence += 1; return `demo-quote-${sequence}` }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

class Query implements PromiseLike<{ data: unknown; error: null }> {
  /** Each filter returns true for rows to keep, like PostgREST's own predicates. */
  private filters: ((r: Row) => boolean)[] = []
  private sort: { column: string; ascending: boolean } | null = null
  private max: number | null = null
  private single = false

  private table: string

  constructor(table: string) { this.table = table }

  // Catalog changes are local to this demo tab and reset when it reloads.
  async insert(values: Row) {
    if (this.table !== 'hubs' && this.table !== 'commodities') return { data: null, error: { message: 'Not available in the demo' } }
    const rows = TABLES[this.table]
    if (rows.some((r) => r.code === values.code)) return { data: null, error: { message: 'That code is already in use' } }
    rows.push({ ...values, id: `demo-${++sequence}` })
    return { data: null, error: null }
  }
  update(values: Row) {
    return { eq: async (column: string, value: unknown) => {
      if (this.table !== 'hubs' && this.table !== 'commodities') return { data: null, error: { message: 'Not available in the demo' } }
      for (const row of TABLES[this.table]) if (row[column] === value) Object.assign(row, values)
      return { data: null, error: null }
    } }
  }
  select(columns: string) { void columns; return this }
  eq(column: string, value: unknown) { this.filters.push((r) => r[column] === value); return this }
  is(column: string, value: unknown) { this.filters.push((r) => (r[column] ?? null) === value); return this }
  gt(column: string, value: unknown) { this.filters.push((r) => Number(r[column]) > Number(value)); return this }
  in(column: string, values: unknown[]) {
    this.filters.push((r) => values.includes(r[column]))
    return this
  }
  neq(column: string, value: unknown) { this.filters.push((r) => r[column] !== value); return this }
  /** Only the `not('col', 'in', '(a,b)')` form the admin screens use. */
  not(column: string, operator: string, value: string) {
    if (operator !== 'in') throw new Error(`demo stub: unsupported not(${operator})`)
    const values = value.replace(/[()]/g, '').split(',').map((v) => v.trim())
    this.filters.push((r) => !values.includes(String(r[column])))
    return this
  }
  order(column: string, opts?: { ascending?: boolean }) {
    this.sort = { column, ascending: opts?.ascending ?? true }
    return this
  }
  limit(n: number) { this.max = n; return this }
  maybeSingle() { this.single = true; return this }

  private run(): { data: unknown; error: null } {
    let rows = (TABLES[this.table] ?? []).slice()
    for (const matches of this.filters) rows = rows.filter(matches)
    if (this.sort) {
      const { column, ascending } = this.sort
      rows.sort((a, b) => {
        const x = a[column] as never, y = b[column] as never
        return (x < y ? -1 : x > y ? 1 : 0) * (ascending ? 1 : -1)
      })
    }
    if (this.max !== null) rows = rows.slice(0, this.max)
    if (this.single) return { data: rows[0] ?? null, error: null }
    return { data: rows, error: null }
  }

  then<A, B>(
    ok?: ((v: { data: unknown; error: null }) => A | PromiseLike<A>) | null,
    bad?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return sleep(60).then(() => this.run()).then(ok, bad)
  }
}

const ok = async <T,>(data: T) => { await sleep(80); return { data, error: null } }
const fail = async (message: string) => { await sleep(80); return { data: null, error: { message } } }

function makeQuote(side: 'buy' | 'sell', commodityId: string, hubId: string, grams: number): TradeQuote {
  const price = f.prices.find((p) => p.commodity_id === commodityId)
  const perKg = side === 'buy' ? price?.sell_price_per_kg_ugx ?? 0 : price?.buy_price_per_kg_ugx ?? 0
  const gross = Math.floor((grams * perKg) / 1000)
  const fee = Math.round(gross * 0.005)
  return {
    id: quoteId(), side, commodity_id: commodityId, hub_id: hubId, grams,
    price_per_kg_ugx: perKg, gross_ugx: gross, fee_ugx: fee,
    net_ugx: side === 'buy' ? gross + fee : gross - fee,
    expires_at: new Date(Date.now() + 90_000).toISOString(),
  }
}

function createDemoClient() {
  const authListeners: ((event: string, session: unknown) => void)[] = []
  const session = { user: { id: f.ME, email: f.profile.email } }

  return {
    from: (table: string) => new Query(table),

    rpc: (name: string, args: Record<string, unknown> = {}) => {
      switch (name) {
        case 'list_agreement_term_options':
          return ok([
            { id: 'demo-cash', field: 'payment', arrangement: 'outright', commodity_id: null, label: 'Cash on delivery', settlement: 'immediate', credit_days: null, is_other: false, is_active: true, sort_order: 10 },
            { id: 'demo-credit', field: 'payment', arrangement: 'outright', commodity_id: null, label: 'Credit 30 days', settlement: 'credit', credit_days: 30, is_other: false, is_active: true, sort_order: 20 },
            { id: 'demo-after-sale', field: 'payment', arrangement: 'consignment', commodity_id: null, label: 'Settlement after sale', settlement: 'after_sale', credit_days: null, is_other: false, is_active: true, sort_order: 10 },
          ])
        case 'list_notification_problems':
          // Demo-only sample; never reflects live provider or job health.
          return ok([{ id: 'demo-notification', created_at: new Date().toISOString(), recipient_name: 'Demo recipient', channel: 'sms', template: 'deposit_credited', status: 'failed', attempts: 5, max_attempts: 5, next_attempt_at: null, claimed_at: null, last_error: 'Demo: provider not configured', provider_reference: null, total_count: 1 }])
        case 'list_contact_enquiries':
          // Demo-only sample. Sending and answering are not modelled, so those calls report that.
          return ok([{
            id: 'demo-enquiry', created_at: new Date().toISOString(), name: 'Demo visitor', email: 'visitor@example.com',
            phone: '0700 000000', topic: 'bulk_buyer', message: 'Demo: we would like a monthly quote for maize.',
            status: 'new', from_member: false, handled_by_name: null, handled_at: null, replies: [],
          }])
        case 'count_new_contact_enquiries':
          return ok(1)
        case 'list_unmatched_deposits':
        case 'list_audited_tables':
        case 'list_my_stock_loss_requests':
        case 'get_my_momo_deposits':
          return ok([])
        case 'public_site_content':
          return { data: { content: {}, commodities: [] }, error: null }
        // Demo figures only.
        case 'public_price_board':
          return { data: [['Maize', 2050, 1950, 2000], ['Beans', 2550, 2400, 2600], ['Groundnuts', 5200, 4900, 5100], ['Rice', 3800, 3600, 3800], ['Coffee', 12500, 11900, 12200]]
            .map(([name, buy, sell, prev]) => ({ code: name, name, buy_price_per_kg_ugx: buy, sell_price_per_kg_ugx: sell, previous_buy_price_per_kg_ugx: prev, published_at: new Date().toISOString() })), error: null }
        case 'get_available_stock':
          return ok(f.stock)
        case 'get_my_wallet_balance':
          return ok(f.walletBalance)
        case 'get_investor_portfolio':
          return ok(f.portfolio)
        case 'get_my_receipts': {
          const limit = Number(args._limit ?? 50)
          return ok(f.receipts.slice(0, limit))
        }
        case 'hub_stock_summary':
          return ok(f.hubStockSummary)
        case 'list_hub_lots':
          return ok(f.hubLots)
        case 'list_hub_transfers':
          return ok([])
        case 'list_farmer_obligations':
        case 'list_farmer_obligation_payments':
        case 'get_my_farmer_obligations':
        case 'list_farmer_disbursement_requests':
          return ok([])
        case 'get_farmer_settlement_summary':
        case 'get_my_farmer_settlement':
        case 'get_farmer_settlement_statement':
        case 'get_my_farmer_settlement_statement':
          return ok([])
        case 'list_farmer_settlement_lines':
        case 'list_my_farmer_settlement_lines':
        case 'list_stocktake_sessions':
        case 'list_stocktake_lines':
          return ok([])
        case 'create_stocktake_session':
        case 'record_stocktake_count':
        case 'submit_stocktake_session':
        case 'approve_stocktake_session':
        case 'cancel_stocktake_session':
        case 'record_lot_quality_inspection':
        case 'record_stock_loss':
        case 'request_stock_loss':
        case 'review_stock_loss':
        case 'accept_bulk_offer_terms':
        case 'negotiate_bulk_offer':
        case 'fulfil_bulk_offer':
        case 'record_manual_commercial_sale':
        case 'upsert_pricing_rule':
        case 'post_bulk_offer_message':
          return ok(null)
        case 'list_lot_quality_inspections':
        case 'list_commercial_sales':
        case 'list_pricing_rules':
        case 'list_bulk_offer_messages':
        case 'list_commercial_sale_allocations':
        case 'list_outright_credit_requests':
        case 'list_farmer_settlement_adjustments':
          return ok([])
        case 'quote_commodity_price':
          return ok([])
        case 'record_outright_credit':
        case 'request_outright_credit':
        case 'approve_outright_credit':
        case 'cancel_outright_credit_request':
        case 'record_consignment_advance':
        case 'pay_farmer_obligation':
        case 'recover_consignment_advance':
        case 'cancel_farmer_obligation':
        case 'request_consignment_advance':
        case 'request_farmer_obligation_payment':
        case 'approve_farmer_disbursement':
        case 'cancel_farmer_disbursement_request':
        case 'record_farmer_settlement_adjustment':
          return ok(null)
        case 'request_hub_transfer':
        case 'approve_hub_transfer':
        case 'dispatch_hub_transfer':
          return ok(null)
        case 'receive_hub_transfer':
        case 'close_hub_transfer_discrepancy':
        case 'propose_hub_transfer_discrepancy':
        case 'withdraw_hub_transfer_discrepancy':
        case 'cancel_hub_transfer':
          return ok(null)
        case 'list_hub_collections':
          return ok(f.hubCollections)
        case 'list_quarantine_decisions':
        case 'list_rejected_stock':
        case 'list_rejected_dispositions':
          return ok([])
        case 'record_rejected_disposition':
          return ok(null)
        case 'list_hub_consignment_payables':
          return ok(f.hubPayables)
        case 'set_farmer_price':
          return ok(1)
        case 'list_farmer_payouts':
          return ok(f.farmerPayouts)
        case 'get_farmer_payables':
          return ok(f.farmerPayableTotals)
        case 'admin_list_users':
          return ok(f.adminUsers)
        case 'list_role_change_requests': {
          // The badge asks for pending only; the screen asks for everything.
          const pendingOnly = args._pending_only !== false
          return ok(pendingOnly
            ? f.roleChangeRequests.filter((r) => r.status === 'pending')
            : f.roleChangeRequests)
        }
        case 'request_role_change':
        case 'approve_role_change':
        case 'reject_role_change':
        case 'cancel_role_change':
          return fail('The demo does not change roles — run against a real project to do that.')
        case 'list_marketplace':
          return ok(f.marketListings)
        case 'get_my_listings':
          return ok(f.myListings)
        case 'get_my_offers':
          return ok(f.myOffers)
        case 'create_listing':
        case 'make_listing_offer':
        case 'accept_listing_offer':
        case 'reject_listing_offer':
        case 'withdraw_listing_offer':
        case 'cancel_listing':
        case 'run_listing_expiry':
          return fail(`The demo does not trade between investors — run against a real project to ${name.replace(/_/g, ' ')}.`)
        case 'get_my_buybacks':
          return ok(f.myBuybacks)
        case 'list_buyback_queue':
          return ok(f.buybackQueue)
        case 'request_buyback':
        case 'quote_buyback':
        case 'accept_buyback':
        case 'decline_buyback':
        case 'settle_buyback':
        case 'run_buyback_expiry':
          return fail(`The demo does not run buy-backs — run against a real project to ${name.replace(/_/g, ' ')}.`)
        case 'get_my_farmer_owed':
          return ok(f.myFarmerOwed)
        case 'get_my_farmer_payouts':
          return ok(f.myFarmerPayouts)
        case 'get_my_farmer_deliveries':
          return ok(f.myFarmerDeliveries)
        case 'request_farmer_payout':
        case 'approve_farmer_payout':
        case 'complete_farmer_payout':
        case 'cancel_farmer_payout':
        case 'buy_out_consignment':
          return fail(`The demo does not move money — run against a real project to ${name.replace(/_/g, ' ')}.`)
        case 'register_farmer':
        case 'receive_delivery':
        case 'release_collection':
          return fail(`The demo does not record ${name}() — run against a real project to do that.`)
        case 'get_statement_money':
          return ok(f.statementMoney)
        case 'get_statement_stock':
          return ok(f.statementStock)
        case 'get_statement_summary':
          return ok([f.statementSummary])
        case 'cancel_collection':
          return ok(null)
        case 'cancel_withdrawal':
          return ok(null)
        case 'remove_payout_destination':
          return ok(null)
        case 'create_trade_quote':
          return ok(makeQuote(
            args._side as 'buy' | 'sell', String(args._commodity_id),
            String(args._hub_id), Number(args._grams),
          ))
        case 'execute_trade_quote':
          // The real function is idempotent per quote; the demo just succeeds and
          // returns an entry id, exactly like the real one.
          return ok('demo-entry')
        case 'receipt_ref':
          // Next reference in the same LB-YYMMDD-NNNNNN shape the database derives.
          return ok(f.nextReceiptRef())
        case 'request_collection':
          return ok(null)
        // --- marketing referrals (demo stubs) ---
        case 'get_my_referral_summary':
          return ok([{ referral_code: 'DEMO2026', total_referrals: 0, activated_referrals: 0, bonus_per_activation_ugx: 0, calculated_earnings_ugx: 0 }])
        case 'get_my_referrals':
          return ok([])
        case 'ensure_my_referral_code':
          return ok('DEMO2026')
        case 'claim_referral_code':
          return ok(null)
        case 'admin_list_referrals':
          return ok([])
        case 'admin_set_referral_bonus':
          return ok(null)
        // --- bulk buyer offers (demo stubs) ---
        case 'get_my_bulk_offers':
        case 'admin_list_bulk_offers':
          return ok([])
        case 'submit_bulk_offer':
        case 'cancel_bulk_offer':
        case 'review_bulk_offer':
          return fail('The demo does not record bulk offers — run against a real project to do that.')
        // --- auditor / reports exports (demo stubs) ---
        case 'report_transaction_log':
        case 'report_notification_dispatch':
        case 'report_stock_movements':
        case 'report_farmer_settlements':
        case 'report_bulk_offers':
          return ok([])
        case 'report_executive_summary':
          return ok([{ period_from: '2026-01-01', period_to: '2026-01-31', total_investors: 0, new_investors: 0, kyc_pending: 0, kyc_approved: 0, deposits_approved_count: 0, deposits_approved_ugx: 0, withdrawals_paid_count: 0, withdrawals_paid_ugx: 0, trades_count: 0, trade_buy_grams: 0, trade_sell_grams: 0, trade_gross_ugx: 0, trade_fees_ugx: 0, revenue_ugx: 0, inventory_grams: 0, active_commodities: 0, active_hubs: 0 }])
        default:
          return fail(`The demo does not model ${name}(). Run against a real project to use it.`)
      }
    },

    auth: {
      getSession: async () => { await sleep(40); return { data: { session }, error: null } },
      onAuthStateChange: (cb: (event: string, session: unknown) => void) => {
        authListeners.push(cb)
        return { data: { subscription: { unsubscribe: () => { authListeners.length = 0 } } } }
      },
      signOut: async () => { await sleep(40); return { error: null } },
    },
  }
}

/**
 * Drop-in replacement for `src/lib/supabase.ts` under `npm run demo`: the Vite
 * demo config aliases that module to this file, so no production build ever
 * contains the fixtures or this stub.
 */
export const supabase = createDemoClient() as unknown as SupabaseClient
