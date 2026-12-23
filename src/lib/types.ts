export type AppRole =
  | 'investor' | 'corporate_investor' | 'farmer' | 'hub_manager'
  | 'platform_admin' | 'marketing_agent' | 'bulk_buyer' | 'auditor'

export type KycStatus = 'not_submitted' | 'pending' | 'approved' | 'rejected'

/** 'Pending verification' is the KYC status; these are the states after that. */
export type AccountStatus = 'active' | 'restricted' | 'suspended' | 'closed'
export type AccountRestriction = 'buying' | 'selling' | 'withdrawals' | 'collections'

export interface Profile {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  kyc_status: KycStatus
  is_active: boolean
  account_status: AccountStatus
  restrictions: AccountRestriction[]
}

export interface Hub { id: string; code: string; name: string; district: string | null }

export interface CurrentPrice {
  commodity_id: string
  code: string
  name: string
  is_active: boolean
  price_id: number
  buy_price_per_kg_ugx: number
  sell_price_per_kg_ugx: number
  published_at: string
}

/** grams includes stock reserved for collection; available_grams is what can be sold or collected. */
export interface HoldingBalance { investor_id: string; commodity_id: string; hub_id: string; grams: number; available_grams: number | null }

export interface AvailableStock { hub_id: string; commodity_id: string; available_grams: number }

export interface TradeQuote {
  id: string
  side: 'buy' | 'sell'
  commodity_id: string
  hub_id: string
  grams: number
  price_per_kg_ugx: number
  gross_ugx: number
  fee_ugx: number
  net_ugx: number
  expires_at: string
}

export type KycApplicantType = 'individual' | 'corporate'

export type KycDocumentType =
  | 'national_id_front' | 'national_id_back' | 'passport_bio_page' | 'selfie'
  | 'proof_of_address' | 'certificate_of_incorporation' | 'other'

export interface KycSubmissionSummary {
  id: string
  status: 'pending' | 'approved' | 'rejected'
  review_note: string | null
  created_at: string
}

/** A KYC submission as the admin queue sees it, with its uploaded documents. */
export interface AdminKycSubmission {
  id: string
  status: 'pending' | 'approved' | 'rejected'
  applicant_type: KycApplicantType
  full_legal_name: string
  date_of_birth: string
  nin: string | null
  national_id_card_number: string | null
  passport_number: string | null
  phone: string | null
  email: string | null
  physical_address: string
  next_of_kin_name: string
  next_of_kin_phone: string
  organisation_name: string | null
  organisation_registration_number: string | null
  organisation_tin: string | null
  nira_verification_id: string | null
  review_note: string | null
  created_at: string
  reviewed_at: string | null
  documents: { id: string; document_type: KycDocumentType; storage_path: string }[]
}

export type DepositStatus = 'pending' | 'approved' | 'rejected'

export interface BankDepositRequest {
  id: string
  amount_ugx: number
  bank_reference: string
  status: DepositStatus
  review_note: string | null
  created_at: string
}

export type MomoDepositStatus = 'awaiting_payment' | 'paid' | 'expired' | 'cancelled'

/** An investor's Mobile Money deposit intent (get_my_momo_deposits). */
export interface MomoDeposit {
  id: string
  amount_ugx: number
  momo_network: 'MTN' | 'AIRTEL'
  momo_number: string
  reference: string
  status: MomoDepositStatus
  expires_at: string
  created_at: string
  matched_at: string | null
}

/** The limits initiate_momo_deposit() enforces, read so the form can say them first. */
export interface MomoDepositSettings {
  deposits_enabled: boolean
  momo_deposit_min_ugx: number
  momo_deposit_max_ugx: number
  momo_deposit_intent_minutes: number
}

/** Money that reached the aggregator without matching a deposit (list_unmatched_deposits). */
export interface UnmatchedMomoDeposit {
  id: string
  provider: string
  provider_reference: string
  amount_ugx: number
  payer_number: string | null
  payer_name: string | null
  reason: string
  status: 'open' | 'resolved'
  arrived_at: string
  resolution_note: string | null
  resolved_by_name: string | null
}

export type JournalEntryType =
  | 'deposit' | 'withdrawal' | 'trade_buy' | 'trade_sell' | 'fee'
  | 'farmer_cashout' | 'adjustment' | 'reversal' | 'storage_charge' | 'market_trade'

/** One line on the investor's wallet account: credit adds money, debit removes it. */
export interface WalletLine {
  id: number
  debit: number
  credit: number
  journal_entries: { entry_type: JournalEntryType; memo: string | null; created_at: string } | null
}

/** A bank deposit request as the admin queue sees it, with the investor's details. */
export interface AdminDepositRequest {
  id: string
  amount_ugx: number
  bank_reference: string
  proof_path: string
  status: DepositStatus
  review_note: string | null
  created_at: string
  reviewed_at: string | null
  investor: { full_name: string | null; email: string | null; phone: string | null } | null
}

export interface PriceRow {
  id: number
  buy_price_per_kg_ugx: number
  sell_price_per_kg_ugx: number
  farmer_price_per_kg_ugx: number | null
  is_emergency_override: boolean
  note: string | null
  published_at: string
  publisher: { full_name: string | null; email: string | null } | null
}

/** A commodity as the admin prices page sees it, with its current price if any. */
export interface AdminCommodity {
  id: string
  code: string
  name: string
  is_active: boolean
  current: Omit<PriceRow, 'publisher' | 'note' | 'is_emergency_override'> | null
}

export type WithdrawalMethod = 'mobile_money' | 'bank'
export type WithdrawalStatus = 'pending' | 'approved' | 'paid' | 'rejected' | 'cancelled' | 'failed'

export interface WithdrawalSettings {
  withdrawals_enabled: boolean
  withdrawal_fee_ugx: number
  withdrawal_min_ugx: number
  withdrawal_max_ugx: number
  payout_destination_cooldown_hours: number
  payout_destination_max: number
}

/** A Mobile Money number or bank account the investor saved to be paid out to. */
export interface PayoutDestination {
  id: string
  method: WithdrawalMethod
  momo_network: 'MTN' | 'AIRTEL' | null
  momo_number: string | null
  bank_name: string | null
  bank_account_name: string | null
  bank_account_number: string | null
  usable_from: string
  created_at: string
}

export interface Withdrawal {
  id: string
  amount_ugx: number
  fee_ugx: number
  method: WithdrawalMethod
  momo_network: 'MTN' | 'AIRTEL' | null
  momo_number: string | null
  bank_name: string | null
  bank_account_name: string | null
  bank_account_number: string | null
  status: WithdrawalStatus
  needs_second_approval: boolean
  first_approved_by: string | null
  second_approved_by: string | null
  decision_note: string | null
  payout_reference: string | null
  created_at: string
  decided_at: string | null
}

type Person = { full_name: string | null; email: string | null; phone: string | null } | null

/** A withdrawal as the admin queue sees it, with the investor and first approver. */
export interface AdminWithdrawal extends Withdrawal {
  investor: Person
  first_approver: Person
}

export type SupplyArrangement = 'outright' | 'consignment'

/** One choice in a purchase-agreement dropdown (from list_agreement_term_options). */
export interface AgreementTermOption {
  id: string
  field: 'payment' | 'delivery' | 'quality'
  arrangement: SupplyArrangement | null   // null = offered for both
  commodity_id: string | null             // quality only: null = every commodity
  commodity_name: string | null
  label: string
  settlement: 'immediate' | 'credit' | 'after_sale' | 'advance_then_sale' | null
  credit_days: number | null
  is_other: boolean                       // the "Other (specify)" safety valve
  sort_order: number
  is_active: boolean
}
export type StockOwnerKind = 'luba' | 'farmer' | 'investor'
export type StockState = 'available' | 'reserved' | 'quarantined' | 'in_transit'

export interface StockSummaryRow {
  hub_id: string
  commodity_id: string
  owner_kind: StockOwnerKind
  state: StockState
  grams: number
}

export interface Farmer {
  id: string
  full_name: string
  phone: string | null
  village: string | null
  district: string | null
}

export interface HubLot {
  id: string
  lot_code: string
  commodity_id: string
  arrangement: SupplyArrangement
  farmer_name: string | null
  quality_grade: string | null
  delivered_grams: number
  accepted_grams: number
  quarantined_grams: number
  rejected_grams: number
  rejection_reason: string | null
  farmer_price_per_kg_ugx: number | null
  reference: string | null
  received_by_name: string | null
  received_at: string
  still_quarantined_grams: number
  agreement_reference: string | null
  payment_terms: string | null
  quality_terms: string | null
  delivery_terms: string | null
  agreement_notes: string | null
}

export interface QuarantinedLot {
  id: string
  lot_code: string
  hub_id: string
  commodity_id: string
  arrangement: SupplyArrangement
  farmer_name: string | null
  quality_grade: string | null
  reference: string | null
  received_by: string | null
  received_by_name: string | null
  received_at: string
  quarantined_grams: number
}

export interface QuarantineDecision {
  lot_id: string
  lot_code: string
  hub_id: string
  commodity_id: string
  arrangement: SupplyArrangement
  farmer_name: string | null
  decision: 'released' | 'rejected'
  grams: number
  note: string | null
  decided_by_name: string | null
  decided_at: string
}

export type RejectedDisposition = 'returned_to_farmer' | 'held_pending_dispute' | 'disposed' | 'salvage_sold'

export interface RejectedStock {
  lot_id: string
  lot_code: string
  hub_id: string
  commodity_id: string
  arrangement: SupplyArrangement
  farmer_name: string | null
  rejected_grams: number
  dispositioned_grams: number
  outstanding_grams: number
  is_held: boolean
  last_note: string | null
  rejected_at: string
}

export interface RejectedDispositionRecord {
  id: number
  lot_id: string
  lot_code: string
  hub_id: string
  commodity_id: string
  farmer_name: string | null
  disposition: RejectedDisposition
  grams: number
  note: string
  recorded_by_name: string | null
  recorded_at: string
}

export type CollectionStatus = 'requested' | 'approved' | 'collected' | 'rejected' | 'cancelled' | 'locked'

export interface Collection {
  id: string
  hub_id: string
  commodity_id: string
  grams: number
  collector_name: string
  collector_phone: string | null
  preferred_date: string | null
  collection_code: string
  status: CollectionStatus
  note: string | null
  created_at: string
  released_at: string | null
}

/** A collection as the admin queue sees it. */
export interface AdminCollection extends Collection {
  failed_code_attempts: number
  investor: { full_name: string | null; email: string | null } | null
}

/** What a hub manager sees: no collection code. */
export interface HubCollection {
  id: string
  commodity_id: string
  grams: number
  investor_name: string | null
  collector_name: string
  collector_phone: string | null
  preferred_date: string | null
  status: 'approved' | 'locked'
  lot_codes: string | null
  created_at: string
}

export type HubTransferStatus =
  | 'requested'
  | 'approved'
  | 'in_transit'
  | 'partially_received'
  | 'received'
  | 'cancelled'

export interface HubTransfer {
  id: string
  client_request_id: string
  source_hub_id: string
  source_hub_code: string
  source_hub_name: string
  destination_hub_id: string
  destination_hub_code: string
  destination_hub_name: string
  commodity_id: string
  commodity_code: string
  commodity_name: string
  owner_kind: StockOwnerKind
  owner_id: string | null
  requested_grams: number
  dispatched_grams: number
  received_grams: number
  discrepancy_grams: number
  status: HubTransferStatus
  reference: string | null
  note: string | null
  receipt_note: string | null
  receipt_condition: string | null
  requested_by: string
  requested_at: string
  approved_by: string | null
  approved_at: string | null
  dispatched_by: string | null
  dispatched_at: string | null
  received_by: string | null
  received_at: string | null
  cancelled_by: string | null
  cancelled_at: string | null
  cancel_reason: string | null
  /** A write-off of the stock still in transit is proposed by one admin and confirmed by another. */
  discrepancy_proposed_by: string | null
  discrepancy_proposed_at: string | null
  discrepancy_proposal_note: string | null
  discrepancy_proposed_grams: number | null
}

/**
 * One commodity as `get_investor_portfolio()` reports it: what is held, what it
 * cost, what it is worth at the latest sell price, and the profit that is only
 * on paper (unrealised) versus already banked (realised).
 *
 * Realised P&L is net sale proceeds, minus the cost of the grams sold, minus the
 * cost of stock written off as storage loss, minus storage charges paid.
 */
export interface PortfolioRow {
  commodity_id: string
  commodity_name: string
  held_grams: number
  cost_basis_ugx: number
  market_value_ugx: number
  unrealised_pnl_ugx: number
  realised_pnl_ugx: number
  storage_cost_ugx: number
  realised_sale_ugx: number
  quarantined_grams: number
}

/** One money movement on the investor's wallet, with the reference they can quote on the phone. */
export interface Receipt {
  receipt_ref: string
  entry_type: JournalEntryType
  amount_ugx: number
  memo: string | null
  posted_at: string
}

/** A single purchase still held, from `lot_cost_balances`. */
export interface HeldPurchase {
  lot_cost_id: number
  lot_id: string
  commodity_id: string
  grams_remaining: number
  cost_remaining_ugx: number
}

/** One money movement on a monthly statement. */
export interface StatementMoneyRow {
  entry_id: string
  receipt_ref: string
  entry_type: JournalEntryType
  amount_ugx: number
  memo: string | null
  posted_at: string
}

/** One stock movement on a monthly statement. */
export interface StatementStockRow {
  moved_at: string
  movement: string
  commodity: string
  grams: number
}

/** Where things stood at the end of the statement month. */
export interface StatementSummary {
  wallet_ugx: number
  held_grams: number
  held_cost_ugx: number
  quarantined_grams: number
}

/** One consignment lot at a hub, with what it owes the farmer. `owed_ugx` is null until a price is agreed. */
export interface HubPayable {
  lot_id: string
  lot_code: string
  farmer_id: string
  farmer_name: string
  farmer_phone: string | null
  commodity: string
  held_grams: number
  price_per_kg: number | null
  price_agreed_on: string | null
  owed_ugx: number | null
  delivered_at: string
}

export type FarmerPayoutStatus = 'requested' | 'approved' | 'paid' | 'cancelled'

/**
 * One farmer payout as `list_farmer_payouts()` returns it. `destination` is
 * already formatted the way the person paying it needs to see it — the money is
 * about to leave the business, so the screen shows it exactly as it will be sent.
 */
export interface FarmerPayout {
  requested_by?: string
  id: string
  farmer_name: string
  farmer_phone: string | null
  hub_name: string
  amount_ugx: number
  method: 'mobile_money' | 'bank'
  destination: string
  status: FarmerPayoutStatus
  requested_at: string
  requested_by_name: string | null
  approved_by_name: string | null
  paid_by_name: string | null
  payout_reference: string | null
  note: string | null
  cancel_reason: string | null
}

export type FarmerObligationKind = 'outright_credit' | 'consignment_advance'
export type FarmerObligationStatus = 'open' | 'partially_settled' | 'settled' | 'cancelled'

export interface FarmerObligation {
  id: string
  kind: FarmerObligationKind
  farmer_id: string
  farmer_name: string
  hub_id: string
  hub_name: string
  lot_id: string | null
  lot_code: string | null
  commodity_id: string | null
  commodity_name: string | null
  principal_ugx: number
  amount_settled_ugx: number
  outstanding_ugx: number
  due_date: string | null
  status: FarmerObligationStatus
  note: string | null
  reference: string | null
  created_by: string
  created_at: string
  cancelled_at: string | null
  cancel_reason: string | null
}

export type FarmerDisbursementKind = 'consignment_advance' | 'obligation_payment'
export type FarmerDisbursementStatus = 'pending' | 'approved' | 'cancelled'

export interface FarmerDisbursementRequest {
  id: string
  kind: FarmerDisbursementKind
  farmer_id: string
  farmer_name: string
  hub_name: string
  commodity_name: string | null
  obligation_id: string | null
  lot_id: string | null
  amount_ugx: number
  method: 'mobile_money' | 'bank'
  momo_network: string | null
  momo_number: string | null
  bank_name: string | null
  bank_account_number: string | null
  reference: string | null
  note: string | null
  status: FarmerDisbursementStatus
  requested_by: string
  requested_by_name: string | null
  requested_at: string
  approved_by_name: string | null
  approved_at: string | null
  cancelled_by_name: string | null
  cancelled_at: string | null
  cancel_reason: string | null
}

/** One row of the admin Users list (admin_list_users). */
export interface AdminUser {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  kyc_status: KycStatus
  account_status: AccountStatus
  restrictions: AccountRestriction[]
  roles: AppRole[]
  wallet_ugx: number
  created_at: string
}

/** One change in an account's status history (admin_account_status_history). */
export interface AccountStatusEvent {
  id: number
  from_status: AccountStatus
  to_status: AccountStatus
  from_restrictions: AccountRestriction[]
  to_restrictions: AccountRestriction[]
  reason: string
  changed_by_name: string | null
  created_at: string
}

/** report_inventory(): grams at one hub for one commodity; the columns add up to total_grams. */
export interface InventoryRow {
  hub_id: string
  commodity_id: string
  luba_available: number
  farmer_available: number
  investor_available: number
  investor_reserved: number
  other_reserved: number
  quarantined: number
  in_transit: number
  total_grams: number
}

/** report_revenue(): income for one day, by account it was posted to and what caused it. */
export interface RevenueRow { day: string; source: string; entry_type: string; revenue_ugx: number; entries: number }

/** report_trade_volume(): executed trades for one commodity and side. */
export interface TradeVolumeRow { commodity_id: string; side: 'buy' | 'sell'; trades: number; grams: number; gross_ugx: number; fee_ugx: number }

/** report_kyc_audit(): one KYC submission and the decision made on it. */
export interface KycAuditRow {
  submission_id: string
  submitted_at: string
  applicant_type: KycApplicantType
  applicant_name: string
  applicant_email: string | null
  status: 'pending' | 'approved' | 'rejected'
  reviewed_at: string | null
  reviewer_name: string | null
  review_note: string | null
  nira_verification_id: string | null
}

export interface TransactionLogRow {
  line_id: number
  entry_id: string
  created_at: string
  entry_type: string
  reference: string | null
  memo: string | null
  account_type: string
  owner_name: string | null
  owner_email: string | null
  debit_ugx: number
  credit_ugx: number
}

export interface NotificationDispatchRow {
  id: string
  created_at: string
  recipient_name: string | null
  recipient_contact: string | null
  channel: string
  template: string
  status: string
  attempts: number
  sent_at: string | null
  last_error: string | null
  provider_reference: string | null
}

export interface BulkOfferReportRow {
  id: string
  created_at: string
  status: string
  buyer_name: string | null
  buyer_email: string | null
  commodity_name: string
  hub_name: string | null
  quantity_grams: number
  offered_price_per_kg_ugx: number
  notes: string | null
  admin_note: string | null
  decided_at: string | null
}

export interface StockMovementReportRow {
  day: string
  hub_id: string
  commodity_id: string
  movement_type: string
  owner_kind: string
  state: string
  movements: number
  grams_in: number
  grams_out: number
}

export interface FarmerSettlementReportRow {
  farmer_id: string
  farmer_name: string
  farmer_phone: string | null
  lots_received: number
  outright_lots: number
  consignment_lots: number
  delivered_grams: number
  accepted_grams: number
  rejected_grams: number
  quarantined_grams: number
  payouts_paid_ugx: number
  payouts_paid_count: number
  payouts_pending_ugx: number
  last_delivery_at: string | null
}

export interface ExecutiveSummaryRow {
  period_from: string
  period_to: string
  total_investors: number
  new_investors: number
  kyc_pending: number
  kyc_approved: number
  deposits_approved_count: number
  deposits_approved_ugx: number
  withdrawals_paid_count: number
  withdrawals_paid_ugx: number
  trades_count: number
  trade_buy_grams: number
  trade_sell_grams: number
  trade_gross_ugx: number
  trade_fees_ugx: number
  revenue_ugx: number
  inventory_grams: number
  active_commodities: number
  active_hubs: number
}

/**
 * What a farmer sees of their own money, from `get_my_farmer_payouts()`.
 * Deliberately not `FarmerPayout`: the staff version carries who requested and
 * approved it and the internal note, none of which concerns the farmer.
 */
export interface MyFarmerPayout {
  id: string
  amount_ugx: number
  method: 'mobile_money' | 'bank'
  reference: string | null
  status: FarmerPayoutStatus
  requested_at: string
  paid_at: string | null
  cancel_reason: string | null
}

/** One delivered lot, from `get_my_farmer_deliveries()`. */
export interface MyFarmerDelivery {
  lot_code: string
  commodity: string
  hub: string
  quality_grade: string | null
  accepted_grams: number
  held_grams: number
  price_per_kg: number | null
  price_agreed_on: string | null
  received_at: string
}

/** Owed and on its way, from `get_my_farmer_owed()`. */
export interface MyFarmerOwed {
  farmer_name: string
  owed_ugx: number
  on_its_way_ugx: number
}

export type RoleChangeAction = 'grant' | 'revoke'
export type RoleChangeStatus = 'pending' | 'approved' | 'rejected' | 'cancelled'

/**
 * One entry in the role change queue (`list_role_change_requests`).
 * `can_decide` is false on your own requests: the database refuses them anyway,
 * and showing the button would only teach an admin that the button lies.
 */
export interface RoleChangeRequest {
  id: string
  user_id: string
  user_name: string | null
  user_email: string | null
  role: AppRole
  action: RoleChangeAction
  status: RoleChangeStatus
  reason: string
  requested_by_name: string | null
  requested_at: string
  decided_by_name: string | null
  decided_at: string | null
  decision_note: string | null
  can_decide: boolean
}

export type StaffInviteStatus = 'pending' | 'approved' | 'activated' | 'revoked' | 'expired' | 'failed'

/** A staff account provisioning request (two-admin rule). */
export interface StaffInvite {
  id: string
  email: string
  full_name: string | null
  role: AppRole
  hub_id: string | null
  hub_name: string | null
  reason: string
  status: StaffInviteStatus
  requested_by: string
  requested_by_name: string | null
  requested_at: string
  approved_by: string | null
  approved_by_name: string | null
  approved_at: string | null
  decided_by: string | null
  decided_by_name: string | null
  decided_at: string | null
  decision_note: string | null
  auth_user_id: string | null
  expires_at: string
  error_message: string | null
  can_approve: boolean
}

export type BuybackArrangementPref = 'funded' | 'conditional'
export type BuybackRequestStatus = 'open' | 'quoted' | 'matched' | 'completed' | 'withdrawn' | 'expired'
export type BuybackMatchStatus = 'reserved' | 'settled' | 'declined' | 'expired'

/**
 * One buy-back an investor has asked for, and the arrangement that came back
 * (`get_my_buybacks`). The request and its arrangement are one row per match, so
 * a request that is still waiting shows with null match fields.
 */
export interface MyBuyback {
  request_id: string
  commodity: string
  hub: string
  requested_grams: number
  asking_price_per_kg: number
  request_status: BuybackRequestStatus
  requested_at: string
  match_id: string | null
  match_grams: number | null
  price_per_kg: number | null
  gross_ugx: number | null
  fee_ugx: number | null
  net_ugx: number | null
  funded: boolean | null
  due_at: string | null
  match_status: BuybackMatchStatus | null
}

/**
 * The admin queue (`list_buyback_queue`). `available_ugx` is repeated on every
 * row because it is what decides whether an offer can be funded at all.
 */
export interface BuybackQueueRow {
  request_id: string
  investor_name: string | null
  investor_phone: string | null
  hub: string
  commodity: string
  grams: number
  asking_price_per_kg: number
  wants: BuybackArrangementPref
  note: string | null
  status: BuybackRequestStatus
  requested_at: string
  match_id: string | null
  match_grams: number | null
  match_price_per_kg: number | null
  match_net_ugx: number | null
  funded: boolean | null
  due_at: string | null
  match_status: BuybackMatchStatus | null
  available_ugx: number
}

export type ListingStatus = 'active' | 'offer_pending' | 'sold' | 'cancelled' | 'expired'
export type ListingOfferStatus = 'pending' | 'accepted' | 'rejected' | 'withdrawn' | 'superseded' | 'expired' | 'failed'

/** One listing on the open market (`list_marketplace`). Everyone signed in sees this. */
export interface MarketListing {
  listing_id: string
  seller_name: string
  is_mine: boolean
  hub: string
  commodity: string
  grams: number
  asking_price_per_kg: number
  published_sell_ugx: number | null
  note: string | null
  status: ListingStatus
  expires_at: string
  created_at: string
}

/** A listing of my own, with any offer on it (`get_my_listings`). */
export interface MyListing {
  listing_id: string
  commodity: string
  hub: string
  grams: number
  asking_price_per_kg: number
  status: ListingStatus
  expires_at: string
  created_at: string
  offer_id: string | null
  offer_buyer: string | null
  offer_grams: number | null
  offer_price_per_kg: number | null
  offer_net_ugx: number | null
  offer_status: ListingOfferStatus | null
  offer_message: string | null
  offer_fee_ugx: number | null
  /** Who bears Luba's fee on this offer, fixed when the offer was made. */
  offer_fee_payer: FeePayer | null
}

/** Who bears Luba's marketplace fee: on top of the price (buyer) or out of it (seller). */
export type FeePayer = 'buyer' | 'seller'

/** An offer I have made on somebody else's listing (`get_my_offers`). */
export interface MyOffer {
  offer_id: string
  listing_id: string
  commodity: string
  hub: string
  seller_name: string
  grams: number
  price_per_kg: number
  gross_ugx: number
  fee_ugx: number
  total_ugx: number
  status: ListingOfferStatus
  listing_status: ListingStatus
  message: string | null
  created_at: string
  fee_payer: FeePayer
}

/** What a visitor says their enquiry is about (`contact_enquiries.topic`). */
export type EnquiryTopic = 'farmer_supplier' | 'investor' | 'bulk_buyer' | 'account_support' | 'other'
export type EnquiryStatus = 'new' | 'answered' | 'closed'

/** One answer given to an enquiry. `email` replies are queued for sending; the others record a call or chat. */
export interface EnquiryReply {
  id: string
  created_at: string
  via: 'email' | 'phone' | 'whatsapp'
  body: string
  by: string
}

/** One row of the admin Enquiries list (`list_contact_enquiries`). */
export interface ContactEnquiry {
  id: string
  created_at: string
  name: string
  email: string | null
  phone: string | null
  topic: EnquiryTopic
  message: string
  status: EnquiryStatus
  from_member: boolean
  handled_by_name: string | null
  handled_at: string | null
  replies: EnquiryReply[]
}

export interface MarketplaceTradeRow {
  offer_id: string; traded_at: string; reference: string; commodity: string; hub: string
  seller: string; buyer: string; grams: number; price_per_kg: number; gross_ugx: number
  fee_ugx: number; fee_payer: 'buyer' | 'seller'; buyer_paid_ugx: number; seller_received_ugx: number
}

export interface BuybackReportRow {
  request_id: string; match_id: string | null; activity_at: string; status: string; investor: string
  commodity: string; hub: string; grams: number; price_per_kg: number; gross_ugx: number | null
  fee_ugx: number | null; net_ugx: number | null; funded: boolean | null; due_at: string | null
}
