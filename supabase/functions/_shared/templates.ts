// Message text for each notification template. Pure functions, no I/O.
// The template names match what the database writes into notification_outbox.template.

export type Channel = 'sms' | 'email'
export type Payload = Record<string, unknown>
export interface Rendered { subject?: string; body: string }

const ugx = (v: unknown) => `UGX ${Number(v).toLocaleString('en-US')}`
const reason = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)

interface Copy { subject: string; sms: string; email: string }

const TEMPLATES: Record<string, (p: Payload) => Copy> = {
  kyc_approved: () => ({
    subject: 'Your Luba account is verified',
    sms: 'Luba: your identity is verified. You can now trade and withdraw.',
    email: 'Your identity documents have been approved. You can now buy and sell commodities, and withdraw funds.',
  }),
  kyc_rejected: (p) => ({
    subject: 'Your Luba verification needs attention',
    sms: `Luba: we could not verify your documents${reason(p.reason) ? ` (${reason(p.reason)})` : ''}. Open the app to resubmit.`,
    email: `We could not approve your identity documents.${reason(p.reason) ? `\n\nReason: ${reason(p.reason)}` : ''}\n\nYou can submit them again from the Verification page.`,
  }),
  deposit_credited: (p) => ({
    subject: 'Your deposit has been credited',
    sms: `Luba: ${ugx(p.amount_ugx)} has been added to your wallet (ref ${p.reference}).`,
    email: `Your bank deposit of ${ugx(p.amount_ugx)} (reference ${p.reference}) has been confirmed and added to your wallet.`,
  }),
  deposit_rejected: (p) => ({
    subject: 'Your deposit could not be confirmed',
    sms: `Luba: we could not confirm your deposit of ${ugx(p.amount_ugx)} (ref ${p.reference})${reason(p.reason) ? `: ${reason(p.reason)}` : ''}.`,
    email: `We could not confirm your bank deposit of ${ugx(p.amount_ugx)} (reference ${p.reference}).${reason(p.reason) ? `\n\nReason: ${reason(p.reason)}` : ''}`,
  }),
  withdrawal_paid: (p) => ({
    subject: 'Your withdrawal has been sent',
    sms: `Luba: your withdrawal of ${ugx(p.amount_ugx)} has been sent to your saved destination.`,
    email: `Your withdrawal of ${ugx(p.amount_ugx)} has been paid out to your saved destination.`,
  }),
  withdrawal_rejected: (p) => ({
    subject: 'Your withdrawal was declined',
    sms: `Luba: your withdrawal of ${ugx(p.amount_ugx)} was declined. The money is back in your wallet.`,
    email: `Your withdrawal of ${ugx(p.amount_ugx)} was declined. The amount has been returned to your wallet.`,
  }),
  price_missing: (p) => {
    const names = Array.isArray(p.commodities) ? (p.commodities as unknown[]).map(String) : []
    const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3} more` : '')
    return {
      subject: `No ${p.slot} price published`,
      sms: `Luba: the ${p.slot} price window has closed with no price for ${shown}. Publish in Admin > Prices.`,
      email: `The ${p.slot} price window has closed and these commodities have no price: ${names.join(', ')}.\n\nPublish them from Admin > Prices. Changes outside the window must be marked as an emergency with a reason.`,
    }
  },
  withdrawal_failed: (p) => ({
    subject: 'Your withdrawal could not be completed',
    sms: `Luba: your withdrawal of ${ugx(p.amount_ugx)} could not be completed. The money is back in your wallet.`,
    email: `Your withdrawal of ${ugx(p.amount_ugx)} could not be completed. The amount has been returned to your wallet.`,
  }),
}

export function render(template: string, channel: Channel, payload: Payload): Rendered {
  const build = TEMPLATES[template]
  if (!build) throw new Error(`Unknown notification template: ${template}`)
  const copy = build(payload)
  return channel === 'sms'
    ? { body: copy.sms }
    : { subject: copy.subject, body: `${copy.email}\n\n— Luba Modern Market` }
}

export const KNOWN_TEMPLATES = Object.keys(TEMPLATES)
