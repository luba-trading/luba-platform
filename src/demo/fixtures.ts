/**
 * Fixture data for `npm run demo` — lets the real pages be clicked through in a
 * browser with no Supabase project, no keys and no database.
 *
 * This is deliberately just enough to exercise the screens that were built
 * against the cost-basis and receipts RPCs: one investor with two normal
 * holdings (with cost), one holding bought before cost basis existed (no cost),
 * a sale already banked, and a collection waiting at the hub.
 */

export const ME = 'u1'

export const profile = {
  id: ME, full_name: 'Amina Nakato', email: 'amina@example.com',
  phone: '256772123456', kyc_status: 'approved', is_active: true, account_status: 'active', restrictions: [],
}

// Staff do not trade: the database refuses it and the screens send an admin, hub manager or
// auditor away from the investor pages. So the demo cannot be one account that is both. It has
// two personas for the same person, switched with `?as=investor` or `?as=staff` (see client.ts).
// Staff can only ever see read-only views of fixtures: nothing in the demo moves money.
export const investorRoles = [
  { user_id: ME, role: 'investor' },
]

export const staffRoles = [
  { user_id: ME, role: 'investor' },
  { user_id: ME, role: 'hub_manager' },
  { user_id: ME, role: 'platform_admin' },
]

export const hubManagers = [{ hub_id: 'h1', user_id: ME }]

export const commodities = [
  { id: 'maize', code: 'MZE', name: 'Maize' },
  { id: 'beans', code: 'BNS', name: 'Beans' },
  { id: 'soya', code: 'SOY', name: 'Soya' },
]

export const hubs = [
  { id: 'h1', code: 'KLA', name: 'Kampala hub', district: 'Kampala', is_active: true },
  { id: 'h2', code: 'MBL', name: 'Mbale hub', district: 'Mbale', is_active: true },
]

export const prices = [
  { commodity_id: 'maize', code: 'MZE', name: 'Maize', is_active: true, price_id: 9, buy_price_per_kg_ugx: 1950, sell_price_per_kg_ugx: 2050, published_at: iso(-2) },
  { commodity_id: 'beans', code: 'BNS', name: 'Beans', is_active: true, price_id: 8, buy_price_per_kg_ugx: 2400, sell_price_per_kg_ugx: 2550, published_at: iso(-2) },
  { commodity_id: 'soya', code: 'SOY', name: 'Soya', is_active: true, price_id: 7, buy_price_per_kg_ugx: 1600, sell_price_per_kg_ugx: 1800, published_at: iso(-2) },
]

export const stock = [
  { hub_id: 'h1', commodity_id: 'maize', available_grams: 420000 },
  { hub_id: 'h1', commodity_id: 'beans', available_grams: 180000 },
]

export const holdings = [
  { investor_id: ME, commodity_id: 'maize', hub_id: 'h1', grams: 45000, available_grams: 45000 },
  { investor_id: ME, commodity_id: 'beans', hub_id: 'h1', grams: 120000, available_grams: 120000 },
  { investor_id: ME, commodity_id: 'soya', hub_id: 'h2', grams: 8000, available_grams: 8000 },
]

/** What `get_investor_portfolio()` returns. Soya was bought before cost basis existed. */
export const portfolio = [
  {
    commodity_id: 'maize', commodity_name: 'Maize',
    held_grams: 45000, cost_basis_ugx: 88000, market_value_ugx: 92250,
    unrealised_pnl_ugx: 4250, realised_pnl_ugx: 36000,
    storage_cost_ugx: 0, realised_sale_ugx: 420000, quarantined_grams: 0,
  },
  {
    commodity_id: 'beans', commodity_name: 'Beans',
    held_grams: 120000, cost_basis_ugx: 288000, market_value_ugx: 306000,
    unrealised_pnl_ugx: 18000, realised_pnl_ugx: -4500,
    storage_cost_ugx: 4500, realised_sale_ugx: 0, quarantined_grams: 0,
  },
  {
    commodity_id: 'soya', commodity_name: 'Soya',
    held_grams: 8000, cost_basis_ugx: 0, market_value_ugx: 14400,
    unrealised_pnl_ugx: 14400, realised_pnl_ugx: 0,
    storage_cost_ugx: 0, realised_sale_ugx: 0, quarantined_grams: 2000,
  },
]

export const receipts = [
  { receipt_ref: 'LB-261210-000004', entry_type: 'trade_sell', amount_ugx: 420000, memo: 'Sell 200 kg', posted_at: iso(-1, 15) },
  { receipt_ref: 'LB-261210-000003', entry_type: 'trade_buy', amount_ugx: -288000, memo: 'Buy 120 kg', posted_at: iso(-1, 11) },
  { receipt_ref: 'LB-261209-000002', entry_type: 'withdrawal', amount_ugx: -150000, memo: 'Mobile Money payout', posted_at: iso(-2, 9) },
  { receipt_ref: 'LB-261209-000001', entry_type: 'deposit', amount_ugx: 500000, memo: 'Bank deposit · CRDB-88213', posted_at: iso(-2, 8) },
  { receipt_ref: 'LB-261205-000002', entry_type: 'fee', amount_ugx: -2250, memo: 'Transaction fee', posted_at: iso(-6, 16) },
  { receipt_ref: 'LB-261205-000001', entry_type: 'trade_buy', amount_ugx: -88000, memo: 'Buy 45 kg', posted_at: iso(-6, 12) },
]

export const walletBalance = 187000

export const collectionRequests = [
  {
    id: 'c1', investor_id: ME, hub_id: 'h1', commodity_id: 'maize', grams: 10000,
    collector_name: 'Amina Nakato', collector_phone: '256772123456', preferred_date: null,
    collection_code: '482913', status: 'approved', note: null,
    created_at: iso(-3), released_at: null,
  },
]

export const journalLines = [
  { id: 4, account_id: 'acct-1', debit: 0, credit: 420000, journal_entries: { entry_type: 'trade_sell', memo: 'Sell 200 kg', created_at: iso(-1, 15) } },
  { id: 3, account_id: 'acct-1', debit: 288000, credit: 0, journal_entries: { entry_type: 'trade_buy', memo: 'Buy 120 kg', created_at: iso(-1, 11) } },
  { id: 2, account_id: 'acct-1', debit: 150000, credit: 0, journal_entries: { entry_type: 'withdrawal', memo: 'Mobile Money payout', created_at: iso(-2, 9) } },
  { id: 1, account_id: 'acct-1', debit: 0, credit: 500000, journal_entries: { entry_type: 'deposit', memo: 'Bank deposit', created_at: iso(-2, 8) } },
]

export const platformSettings = {
  withdrawals_enabled: true, withdrawal_fee_ugx: 2000, withdrawal_min_ugx: 5000,
  withdrawal_max_ugx: 5000000, payout_destination_cooldown_hours: 24, payout_destination_max: 2,
  marketplace_fee_bps: 100, marketplace_fee_payer: 'buyer',
}

export const payoutDestinations = [
  {
    id: 'd1', method: 'mobile_money', momo_network: 'MTN', momo_number: '256772123456',
    bank_name: null, bank_account_name: null, bank_account_number: null,
    usable_from: iso(-30), created_at: iso(-40),
  },
]

export const withdrawalRequests: unknown[] = []
export const depositRequests: unknown[] = []

/** Days ago (negative) at a Kampala wall-clock hour, as an ISO timestamp. */
function iso(days: number, hour = 10): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  d.setHours(hour, 24, 0, 0)
  return d.toISOString()
}

/** A fresh reference in the database's LB-YYMMDD-NNNNNN shape, for demo trades. */
export function nextReceiptRef(): string {
  const d = new Date()
  const yy = String(d.getFullYear()).slice(2)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const n = String(Number(receipts[0].receipt_ref.slice(-6)) + 1).padStart(6, '0')
  return `LB-${yy}${mm}${dd}-${n}`
}

/** Rows behind the monthly statement, in the shape the three statement RPCs return. */
export const statementMoney = [
  { entry_id: 'e4', receipt_ref: 'LB-261210-000004', entry_type: 'trade_sell', amount_ugx: 420000, memo: 'Sell 200 kg', posted_at: iso(-1, 15) },
  { entry_id: 'e3', receipt_ref: 'LB-261210-000003', entry_type: 'trade_buy', amount_ugx: -288000, memo: 'Buy 120 kg', posted_at: iso(-1, 11) },
  { entry_id: 'e2', receipt_ref: 'LB-261209-000002', entry_type: 'withdrawal', amount_ugx: -150000, memo: 'Mobile Money payout', posted_at: iso(-2, 9) },
  { entry_id: 'e1', receipt_ref: 'LB-261209-000001', entry_type: 'deposit', amount_ugx: 500000, memo: 'Bank deposit · CRDB-88213', posted_at: iso(-2, 8) },
]

export const statementStock = [
  { moved_at: iso(-1, 11), movement: 'trade_buy', commodity: 'Beans', grams: 120000 },
  { moved_at: iso(-1, 15), movement: 'trade_sell', commodity: 'Maize', grams: -200000 },
  { moved_at: iso(-3, 10), movement: 'reservation', commodity: 'Maize', grams: -10000 },
]

export const statementSummary = {
  wallet_ugx: 187000, held_grams: 173000, held_cost_ugx: 376000, quarantined_grams: 2000,
}

/** Consignment stock the platform still owes a farmer for. One lot has no price yet. */
export const hubPayables = [
  {
    lot_id: 'lot-1', lot_code: 'KLA-MZE-261205-01', farmer_id: 'f1', farmer_name: 'John Okello',
    farmer_phone: '0772345678', commodity: 'Maize', held_grams: 120000,
    price_per_kg: 1450, price_agreed_on: iso(-4).slice(0, 10), owed_ugx: 174000, delivered_at: iso(-6),
  },
  {
    lot_id: 'lot-2', lot_code: 'KLA-BNS-261208-01', farmer_id: 'f2', farmer_name: 'Grace Auma',
    farmer_phone: '0773456789', commodity: 'Beans', held_grams: 60000,
    price_per_kg: null, price_agreed_on: null, owed_ugx: null, delivered_at: iso(-3),
  },
]

// Farmers who are owed money, and the payouts already moving. The first two are
// the farmers behind `hubPayables`; the third has been paid and shows what a
// closed payout looks like.
export const farmerPayableTotals = [
  {
    farmer_id: 'f1', farmer_name: 'John Okello', phone: '0772345678', hub_name: 'Kampala hub',
    grams_held: 120000, priced_grams: 120000, owed_ugx: 174000, unpriced_lots: 0, account_balance: 174000,
  },
  {
    farmer_id: 'f2', farmer_name: 'Grace Auma', phone: '0773456789', hub_name: 'Kampala hub',
    grams_held: 60000, priced_grams: 0, owed_ugx: 0, unpriced_lots: 1, account_balance: 0,
  },
  {
    // A different hub. An admin sees every hub, so this row must not appear on the
    // Kampala panel — that is what the hub filter is for.
    farmer_id: 'f3', farmer_name: 'Moses Kigozi', phone: '0774567890', hub_name: 'Mbale hub',
    grams_held: 40000, priced_grams: 40000, owed_ugx: 52000, unpriced_lots: 0, account_balance: 52000,
  },
]

export const farmerPayouts = [
  {
    id: 'fp-1', farmer_name: 'John Okello', farmer_phone: '0772345678', hub_name: 'Kampala hub',
    amount_ugx: 100000, method: 'mobile_money', destination: 'MTN Mobile Money · 0772 345 678',
    status: 'approved', requested_at: iso(-1), requested_by_name: 'Amina Nakato',
    approved_by_name: 'Peter Ssemakula', paid_by_name: null, payout_reference: null,
    note: 'Half of the maize', cancel_reason: null,
  },
  {
    id: 'fp-2', farmer_name: 'Moses Kigozi', farmer_phone: '0700112233', hub_name: 'Kampala hub',
    amount_ugx: 320000, method: 'bank', destination: 'Stanbic · Moses Kigozi · 9030012345678',
    status: 'paid', requested_at: iso(-9), requested_by_name: 'Amina Nakato',
    approved_by_name: 'Peter Ssemakula', paid_by_name: 'Peter Ssemakula',
    payout_reference: 'MOMO-778813', note: null, cancel_reason: null,
  },
]

// The farmer's own view of the same money, as `get_my_farmer_*` returns it.
// Different shape from the staff screens on purpose: no requester names, no
// internal notes, and an explicit paid_at so "sent" can be dated.
export const myFarmerOwed = [
  { farmer_name: 'John Okello', owed_ugx: 74000, on_its_way_ugx: 100000 },
]

export const myFarmerPayouts = [
  {
    id: 'fp-1', amount_ugx: 100000, method: 'mobile_money', reference: null,
    status: 'approved', requested_at: iso(-1), paid_at: null, cancel_reason: null,
  },
  {
    id: 'fp-2', amount_ugx: 320000, method: 'bank', reference: 'MOMO-778813',
    status: 'paid', requested_at: iso(-9), paid_at: iso(-8), cancel_reason: null,
  },
  {
    id: 'fp-3', amount_ugx: 45000, method: 'mobile_money', reference: null,
    status: 'cancelled', requested_at: iso(-14), paid_at: null,
    cancel_reason: 'The number given was for somebody else',
  },
]

export const myFarmerDeliveries = [
  {
    lot_code: 'KLA-MZE-261205-01', commodity: 'Maize', hub: 'Kampala hub', quality_grade: 'A',
    accepted_grams: 120000, held_grams: 15000, price_per_kg: 1450,
    price_agreed_on: iso(-4).slice(0, 10), received_at: iso(-6),
  },
  {
    lot_code: 'KLA-BNS-261208-01', commodity: 'Beans', hub: 'Kampala hub', quality_grade: 'A',
    accepted_grams: 60000, held_grams: 60000, price_per_kg: null,
    price_agreed_on: null, received_at: iso(-3),
  },
]

// Two admins, one of them the demo account, so the Roles screen shows a request
// the viewer cannot approve (their own) next to one they can.
export const adminUsers = [
  {
    id: ME, full_name: 'Amina Nakato', email: 'amina@example.com', phone: '256772123456',
    kyc_status: 'approved', account_status: 'active', restrictions: [],
    roles: ['investor', 'hub_manager', 'platform_admin'], wallet_ugx: 187000, created_at: iso(-40),
  },
  {
    id: 'u2', full_name: 'Peter Ssemakula', email: 'peter@example.com', phone: '256772000111',
    kyc_status: 'approved', account_status: 'active', restrictions: [],
    roles: ['investor', 'platform_admin'], wallet_ugx: 0, created_at: iso(-120),
  },
  {
    id: 'u3', full_name: 'Grace Auma', email: null, phone: '256773456789',
    kyc_status: 'approved', account_status: 'restricted', restrictions: ['withdrawals'],
    roles: ['investor', 'farmer'], wallet_ugx: 45000, created_at: iso(-15),
  },
]

export const roleChangeRequests = [
  {
    id: 'rc-1', user_id: 'u3', user_name: 'Grace Auma', user_email: null,
    role: 'hub_manager', action: 'grant', status: 'pending',
    reason: 'Covering Mbale hub while Sarah is on leave',
    requested_by_name: 'Peter Ssemakula', requested_at: iso(-1),
    decided_by_name: null, decided_at: null, decision_note: null,
    can_decide: true,
  },
  {
    id: 'rc-2', user_id: 'u2', user_name: 'Peter Ssemakula', user_email: 'peter@example.com',
    role: 'auditor', action: 'grant', status: 'pending',
    reason: 'External accountant needs read-only access for the year end',
    requested_by_name: 'Amina Nakato', requested_at: iso(-2),
    decided_by_name: null, decided_at: null, decision_note: null,
    can_decide: false,   // Amina asked for it, so she cannot approve it
  },
  {
    id: 'rc-3', user_id: 'u2', user_name: 'Peter Ssemakula', user_email: 'peter@example.com',
    role: 'platform_admin', action: 'revoke', status: 'rejected',
    reason: 'Was to be stepped down',
    requested_by_name: 'Amina Nakato', requested_at: iso(-9),
    decided_by_name: 'Peter Ssemakula', decided_at: iso(-8),
    decision_note: 'Still needed on the payout rota', can_decide: false,
  },
]

export const hubStockSummary = [
  { hub_id: 'h1', commodity_id: 'maize', owner_kind: 'luba', state: 'available', grams: 300000 },
  { hub_id: 'h1', commodity_id: 'maize', owner_kind: 'farmer', state: 'available', grams: 120000 },
  { hub_id: 'h1', commodity_id: 'maize', owner_kind: 'investor', state: 'available', grams: 45000 },
  { hub_id: 'h1', commodity_id: 'beans', owner_kind: 'farmer', state: 'available', grams: 60000 },
  { hub_id: 'h1', commodity_id: 'beans', owner_kind: 'investor', state: 'available', grams: 120000 },
  { hub_id: 'h1', commodity_id: 'soya', owner_kind: 'investor', state: 'quarantined', grams: 2000 },
]

export const hubLots = [
  {
    id: 'lot-1', lot_code: 'KLA-MZE-261205-01', commodity_id: 'maize', arrangement: 'consignment',
    farmer_name: 'John Okello', quality_grade: 'A', delivered_grams: 125000, accepted_grams: 120000,
    quarantined_grams: 5000, rejected_grams: 0, rejection_reason: null,
    farmer_price_per_kg_ugx: null, reference: 'DEL-118', received_by_name: 'Amina Nakato',
    received_at: iso(-6), still_quarantined_grams: 5000,
  },
  {
    id: 'lot-3', lot_code: 'KLA-MZE-261209-01', commodity_id: 'maize', arrangement: 'outright',
    farmer_name: 'Peter Ssem', quality_grade: 'B', delivered_grams: 300000, accepted_grams: 300000,
    quarantined_grams: 0, rejected_grams: 0, rejection_reason: null,
    farmer_price_per_kg_ugx: 1200, reference: 'DEL-119', received_by_name: 'Amina Nakato',
    received_at: iso(-2), still_quarantined_grams: 0,
  },
]

export const hubCollections = [
  {
    id: 'c1', commodity_id: 'maize', grams: 10000, investor_name: 'Amina Nakato',
    collector_name: 'Amina Nakato', collector_phone: '256772123456', preferred_date: null,
    status: 'approved', lot_codes: 'KLA-MZE-261209-01', created_at: iso(-3),
  },
]

/**
 * Buy-back requests as `get_my_buybacks()` returns them.
 *
 * Three states on purpose, because each one is a different thing to understand:
 * bb-1 has an offer waiting to be accepted, bb-2 is an expired arrangement whose
 * produce came back, and bb-3 is still waiting for Luba to answer. A demo with
 * only completed rows would hide the screen's reason for existing.
 */
export const myBuybacks = [
  {
    request_id: 'bbr-1', commodity: 'Maize', hub: 'Kampala', requested_grams: 40000,
    asking_price_per_kg: 1900, request_status: 'quoted', requested_at: '2026-12-09T08:15:00Z',
    match_id: 'bbm-1', match_grams: 40000, price_per_kg: 1850, gross_ugx: 74000, fee_ugx: 0,
    net_ugx: 74000, funded: false, due_at: '2026-12-19T00:00:00Z', match_status: 'reserved',
  },
  {
    // Accepted, not yet paid: the one state that is neither an offer nor history.
    request_id: 'bbr-5', commodity: 'Beans', hub: 'Kampala', requested_grams: 30000,
    asking_price_per_kg: 2800, request_status: 'matched', requested_at: '2026-12-08T11:20:00Z',
    match_id: 'bbm-5', match_grams: 30000, price_per_kg: 2760, gross_ugx: 82800, fee_ugx: 0,
    net_ugx: 82800, funded: false, due_at: '2026-12-16T00:00:00Z', match_status: 'reserved',
  },
  {
    request_id: 'bbr-2', commodity: 'Beans', hub: 'Kampala', requested_grams: 25000,
    asking_price_per_kg: 2800, request_status: 'expired', requested_at: '2026-11-28T10:40:00Z',
    match_id: 'bbm-2', match_grams: 25000, price_per_kg: 2750, gross_ugx: 68750, fee_ugx: 0,
    net_ugx: 68750, funded: false, due_at: '2026-12-05T00:00:00Z', match_status: 'expired',
  },
  {
    // A funded offer, which is the case the investor can act on with no risk: the
    // money is already there, so accepting pays them rather than starting a wait.
    request_id: 'bbr-4', commodity: 'Maize', hub: 'Kampala', requested_grams: 15000,
    asking_price_per_kg: 1900, request_status: 'quoted', requested_at: '2026-12-10T09:30:00Z',
    match_id: 'bbm-4', match_grams: 15000, price_per_kg: 1880, gross_ugx: 28200, fee_ugx: 0,
    net_ugx: 28200, funded: true, due_at: null, match_status: 'reserved',
  },
  {
    request_id: 'bbr-3', commodity: 'Soya', hub: 'Mbale', requested_grams: 8000,
    asking_price_per_kg: 2400, request_status: 'open', requested_at: '2026-12-10T16:05:00Z',
    match_id: null, match_grams: null, price_per_kg: null, gross_ugx: null, fee_ugx: null,
    net_ugx: null, funded: null, due_at: null, match_status: null,
  },
]

/**
 * The admin queue, kept in step with `myBuybacks` above — the same arrangements,
 * seen from Luba's side. It has to agree with the investor's screen, or one of the
 * two is lying about what has been accepted.
 *
 * `available_ugx` is small on purpose: it is what makes the screen refuse a funded
 * offer, which is the rule worth seeing rather than reading.
 */
export const buybackQueue = [
  {
    request_id: 'bbr-3', investor_name: 'Amina Nakata', investor_phone: '0772123456',
    hub: 'Mbale', commodity: 'Soya', grams: 8000, asking_price_per_kg: 2400,
    wants: 'funded', note: 'Need the money this week for school fees.', status: 'open',
    requested_at: '2026-12-10T16:05:00Z', match_id: null, match_grams: null,
    match_price_per_kg: null, match_net_ugx: null, funded: null, due_at: null,
    match_status: null, available_ugx: 62000,
  },
  {
    // Accepted by the investor, money still owed: due 16 December.
    request_id: 'bbr-5', investor_name: 'Amina Nakata', investor_phone: '0772123456',
    hub: 'Kampala', commodity: 'Beans', grams: 30000, asking_price_per_kg: 2800,
    wants: 'conditional', note: null, status: 'matched',
    requested_at: '2026-12-08T11:20:00Z', match_id: 'bbm-5', match_grams: 30000,
    match_price_per_kg: 2760, match_net_ugx: 82800, funded: false,
    due_at: '2026-12-16T00:00:00Z', match_status: 'reserved', available_ugx: 62000,
  },
  {
    // Offered, not yet accepted — so it is not an agreement and must not appear
    // under "waiting for Luba to pay".
    request_id: 'bbr-1', investor_name: 'Amina Nakata', investor_phone: '0772123456',
    hub: 'Kampala', commodity: 'Maize', grams: 40000, asking_price_per_kg: 1900,
    wants: 'conditional', note: null, status: 'quoted',
    requested_at: '2026-12-09T08:15:00Z', match_id: 'bbm-1', match_grams: 40000,
    match_price_per_kg: 1850, match_net_ugx: 74000, funded: false,
    due_at: '2026-12-19T00:00:00Z', match_status: 'reserved', available_ugx: 62000,
  },
]

/**
 * The open market, as `list_marketplace()` returns it: other people's produce,
 * with the platform price beside it so the asking price can be judged. One row is
 * mine, because a screen that never shows your own listing cannot show how it
 * differs from someone else's.
 */
export const marketListings = [
  {
    listing_id: 'lst-1', seller_name: 'Peter Ssemakula', is_mine: false, hub: 'Kampala',
    commodity: 'Maize', grams: 80000, asking_price_per_kg: 950, published_sell_ugx: 1000,
    note: 'Dry, cleaned, in Kampala since October.', status: 'active',
    expires_at: '2026-12-22T00:00:00Z', created_at: '2026-12-09T09:10:00Z',
  },
  {
    listing_id: 'lst-2', seller_name: 'Grace Auma', is_mine: false, hub: 'Kampala',
    commodity: 'Beans', grams: 25000, asking_price_per_kg: 3100, published_sell_ugx: 2900,
    note: null, status: 'active',
    expires_at: '2026-12-19T00:00:00Z', created_at: '2026-12-10T14:30:00Z',
  },
  {
    listing_id: 'lst-3', seller_name: 'You', is_mine: true, hub: 'Kampala',
    commodity: 'Maize', grams: 20000, asking_price_per_kg: 980, published_sell_ugx: 1000,
    note: null, status: 'active',
    expires_at: '2026-12-20T00:00:00Z', created_at: '2026-12-11T07:45:00Z',
  },
]

/**
 * My listings, one of them with an offer on it. The offer is what the screen exists
 * to show: somebody wants my produce at a price I have to accept or decline.
 */
export const myListings = [
  {
    listing_id: 'lst-3', commodity: 'Maize', hub: 'Kampala', grams: 20000,
    asking_price_per_kg: 980, status: 'offer_pending', expires_at: '2026-12-20T00:00:00Z',
    created_at: '2026-12-11T07:45:00Z',
    offer_id: 'off-1', offer_buyer: 'Grace Auma', offer_grams: 20000,
    offer_price_per_kg: 950, offer_net_ugx: 19000, offer_status: 'pending',
    offer_message: 'Can collect this week.',
    offer_fee_ugx: 0, offer_fee_payer: 'buyer',
  },
]

/** Offers I have made, still waiting on the seller. */
export const myOffers = [
  {
    offer_id: 'off-2', listing_id: 'lst-2', commodity: 'Beans', hub: 'Kampala',
    seller_name: 'Grace Auma', grams: 25000, price_per_kg: 3000, gross_ugx: 75000,
    fee_ugx: 750, total_ugx: 75750, status: 'pending', listing_status: 'offer_pending',
    message: null, created_at: '2026-12-11T08:05:00Z', fee_payer: 'buyer',
  },
]
