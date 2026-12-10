export type AppRole =
  | 'investor' | 'corporate_investor' | 'farmer' | 'hub_manager'
  | 'platform_admin' | 'marketing_agent' | 'bulk_buyer' | 'auditor'

export type KycStatus = 'not_submitted' | 'pending' | 'approved' | 'rejected'

export interface Profile {
  id: string
  full_name: string | null
  email: string | null
  phone: string | null
  kyc_status: KycStatus
  is_active: boolean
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

export interface HoldingBalance { investor_id: string; commodity_id: string; hub_id: string; grams: number }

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

export type JournalEntryType =
  | 'deposit' | 'withdrawal' | 'trade_buy' | 'trade_sell' | 'fee'
  | 'farmer_cashout' | 'adjustment' | 'reversal'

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
