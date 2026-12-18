import type { EnquiryTopic } from './types'

/** The choices on the contact form, in the order a visitor sees them. */
export const ENQUIRY_TOPICS: { value: EnquiryTopic; label: string }[] = [
  { value: 'farmer_supplier', label: 'I am a farmer or supplier' },
  { value: 'investor', label: 'I am an investor' },
  { value: 'bulk_buyer', label: 'I am a bulk buyer' },
  { value: 'account_support', label: 'I need help with my account' },
  { value: 'other', label: 'Something else' },
]

/** Short names for the admin screen. */
export const ENQUIRY_TOPIC_NAME: Record<EnquiryTopic, string> = {
  farmer_supplier: 'Farmer / supplier',
  investor: 'Investor',
  bulk_buyer: 'Bulk buyer',
  account_support: 'Account help',
  other: 'Other',
}
