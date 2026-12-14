export interface OutrightCreditRequest {
  requested_by?: string
  id: string
  lot_code: string
  farmer_name: string
  hub_name: string
  commodity_name: string | null
  amount_ugx: number
  due_date: string | null
  note: string | null
  reference: string | null
  status: 'pending' | 'approved' | 'cancelled'
  requested_by_name: string | null
  requested_at: string
  approved_by_name: string | null
  cancel_reason: string | null
}

/** One farmer's total debt: what they are owed across every lot still in consignment. */
export interface FarmerTotal {
  farmer_id: string
  farmer_name: string
  phone: string | null
  hub_name: string
  grams_held: number
  priced_grams: number
  owed_ugx: number
  unpriced_lots: number
  account_balance: number
}

export interface FarmerSettlementLine {
  occurred_at: string
  line_kind: string
  description: string
  amount_ugx: number
  direction: string
  status: string
  reference: string | null
}

export interface FarmerSettlementStatement {
  farmer_name: string
  farmer_payable_balance_ugx: number
  consignment_priced_value_ugx: number
  consignment_unpriced_lots: number
  outright_credit_recorded_ugx: number
  outright_credit_paid_ugx: number
  outright_credit_outstanding_ugx: number
  consignment_advances_taken_ugx: number
  consignment_advances_recovered_ugx: number
  consignment_advance_outstanding_ugx: number
  farmer_payouts_paid_ugx: number
  settlement_deductions_ugx: number
  settlement_credits_ugx: number
  settlement_adjustments_net_ugx: number
  net_amount_due_to_farmer_ugx: number
}
