// Message text for each notification template. Pure functions, no I/O.
// The template names match what the database writes into notification_outbox.template.

export type Channel = 'sms' | 'email'
export type Payload = Record<string, unknown>
export interface Rendered { subject?: string; body: string }

const ugx = (v: unknown) => `UGX ${Number(v).toLocaleString('en-US')}`
const reason = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
// Grams are the unit the ledger uses; messages lead with kilograms.
const kg = (v: unknown) => `${(Number(v) / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 })} kg`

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
  phone_changed: (p) => ({
    subject: 'The phone number on your Luba account was changed',
    sms: `Luba: the phone number on your account was changed${p.new_phone ? ` to ${p.new_phone}` : ''}. If this was not you, contact Luba support now.`,
    email: `The phone number on your Luba account was changed${p.old_phone ? ` from ${p.old_phone}` : ' (you had none before)'}${p.new_phone ? ` to ${p.new_phone}` : ''}.\n\nIf you made this change, there is nothing to do. If you did not, contact Luba support straight away: someone else may have access to your account.`,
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
  price_published: (p) => ({
    subject: `${p.commodity} price updated`,
    sms: `Luba: ${p.commodity} price now ${ugx(p.buy_price_per_kg_ugx)}/kg (buy) ${ugx(p.sell_price_per_kg_ugx)}/kg (sell).`,
    email: `A new ${p.commodity} price has been published.\n\nBuy price: ${ugx(p.buy_price_per_kg_ugx)} per kg\nSell price: ${ugx(p.sell_price_per_kg_ugx)} per kg\nPublished: ${p.published_at ?? ''}\n\nOpen the Market page to see current prices.`,
  }),
  collection_approved: (p) => ({
    subject: 'Your collection is approved — code inside',
    sms: `Luba: collect ${kg(p.grams)} of ${p.commodity}. Code ${p.code}. Bring your ID to the hub.`,
    email: `Your collection has been approved.\n\nCommodity: ${p.commodity}\nQuantity: ${kg(p.grams)}\nCollection code: ${p.code}${p.preferred_date ? `\nPreferred date: ${p.preferred_date}` : ''}\n\nShow this code and your ID at the hub. Give the code only to the hub staff releasing your produce. If it is entered wrongly five times the request locks and you will need to contact support.`,
  }),
  collection_rejected: (p) => ({
    subject: 'Your collection request was declined',
    sms: `Luba: your collection of ${kg(p.grams)} ${p.commodity} was declined${reason(p.reason) ? `: ${reason(p.reason)}` : ''}. Your stock is still yours.`,
    email: `Your collection request for ${kg(p.grams)} of ${p.commodity} was declined.${reason(p.reason) ? `\n\nReason: ${reason(p.reason)}` : ''}\n\nThe stock remains in your holdings and can be collected on a new request.`,
  }),
  collection_released: (p) => ({
    subject: 'Your produce has been collected',
    sms: `Luba: ${kg(p.grams)} of ${p.commodity} has been released to you.`,
    email: `Your collection is complete: ${kg(p.grams)} of ${p.commodity} has been released at the hub. These kilograms are no longer part of your holdings.`,
  }),
  collection_locked: (p) => ({
    subject: 'Your collection code was entered wrongly',
    sms: `Luba: your collection of ${kg(p.grams)} ${p.commodity} is locked after 5 wrong codes. Contact support.`,
    email: `Your collection of ${kg(p.grams)} of ${p.commodity} has been locked because the release code was entered incorrectly five times.\n\nYour stock is safe and unchanged. Contact support to unlock the collection; staff will check the request before releasing anything.`,
  }),
  trade_buy: (p) => ({
    subject: `You bought ${kg(p.grams)} of ${p.commodity}`,
    sms: `Luba: bought ${kg(p.grams)} ${p.commodity} at ${ugx(p.price_per_kg_ugx)}/kg. Paid ${ugx(p.net_ugx)}. Ref ${p.receipt_ref}.`,
    email: `Your purchase is complete.\n\nCommodity: ${p.commodity}\nQuantity: ${kg(p.grams)}\nPrice: ${ugx(p.price_per_kg_ugx)} per kg\nValue: ${ugx(p.gross_ugx)}\nTransaction fee: ${ugx(p.fee_ugx)}\nTotal taken from your wallet: ${ugx(p.net_ugx)}\n\nReceipt: ${p.receipt_ref}\n\nThe produce is stored in your name at the hub and appears in your holdings.`,
  }),
  trade_sell: (p) => ({
    subject: `You sold ${kg(p.grams)} of ${p.commodity}`,
    sms: `Luba: sold ${kg(p.grams)} ${p.commodity} at ${ugx(p.price_per_kg_ugx)}/kg. Credited ${ugx(p.net_ugx)}. Ref ${p.receipt_ref}.`,
    email: `Your sale is complete.\n\nCommodity: ${p.commodity}\nQuantity: ${kg(p.grams)}\nPrice: ${ugx(p.price_per_kg_ugx)} per kg\nValue: ${ugx(p.gross_ugx)}\nTransaction fee: ${ugx(p.fee_ugx)}\nCredited to your wallet: ${ugx(p.net_ugx)}\n\nReceipt: ${p.receipt_ref}`,
  }),
  withdrawal_failed: (p) => ({
    subject: 'Your withdrawal could not be completed',
    sms: `Luba: your withdrawal of ${ugx(p.amount_ugx)} could not be completed. The money is back in your wallet.`,
    email: `Your withdrawal of ${ugx(p.amount_ugx)} could not be completed. The amount has been returned to your wallet.`,
  }),

  // Farmers. These arrive on a feature phone as often as not, so the SMS leads
  // with the figure and the reference and stops there: one segment, no
  // instructions that only make sense in an app the farmer may not have.
  farmer_payout_paid: (p) => {
    const how = p.method === 'bank' ? 'your bank account' : 'your Mobile Money'
    return {
      subject: 'Luba has sent your payment',
      sms: `Luba: ${ugx(p.amount_ugx)} sent to ${how}. Ref ${p.reference}. Keep this reference.`,
      email: `We have sent ${ugx(p.amount_ugx)} to ${how}.\n\nTransaction reference: ${p.reference}\n\nIf the money has not arrived, contact the hub with this reference and they will trace it.`,
    }
  },
  farmer_payout_cancelled: (p) => {
    // The reason is worth having, but not at the cost of a second SMS segment.
    // If it does not fit, the message still says the payment was cancelled and
    // the reason travels in the email.
    const base = `Luba: a payment of ${ugx(p.amount_ugx)} to you was cancelled.`
    const why = reason(p.reason)
    const withReason = why ? `${base.slice(0, -1)}: ${why}.` : base
    return {
      subject: 'A Luba payment was cancelled',
      sms: withReason.length <= 160 ? withReason : base,
      email: `A payment of ${ugx(p.amount_ugx)} that had been started for you was cancelled, so no money was sent.${reason(p.reason) ? `\n\nReason: ${reason(p.reason)}` : ''}\n\nIf you were expecting this money, contact your hub.`,
    }
  },

  // Investor-to-investor marketplace. Both people are investors with the app, so the
  // messages say what happened and, where money moved, quote the same receipt reference
  // the wallet shows. Nothing leaves a wallet until a seller accepts, and the messages
  // that end without a sale say so, because that is the worry.
  market_offer_received: (p) => {
    const buyer = String(p.buyer ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || 'An investor'
    return {
      subject: `New offer on your ${p.commodity}`,
      sms: `Luba: ${buyer} offers ${ugx(p.price_per_kg_ugx)}/kg for ${kg(p.grams)} of ${p.commodity}. You would receive ${ugx(p.net_ugx)}. Open Marketplace to answer.`,
      email: `${buyer} has made an offer on your ${p.commodity}.\n\nQuantity: ${kg(p.grams)}\nPrice: ${ugx(p.price_per_kg_ugx)} per kg\nYou would receive: ${ugx(p.net_ugx)} (the buyer pays Luba's fee, not you)\n\nOpen the Marketplace to accept or decline. Nothing moves until you accept. If you accept, any part of your listing that is not sold comes straight back to you.`,
    }
  },
  market_offer_accepted: (p) => ({
    subject: `Your offer was accepted: ${kg(p.grams)} of ${p.commodity}`,
    sms: `Luba: your offer was accepted. Bought ${kg(p.grams)} ${p.commodity} at ${ugx(p.price_per_kg_ugx)}/kg. Paid ${ugx(p.total_ugx)}. Ref ${p.receipt_ref}.`,
    email: `The seller accepted your offer.\n\nCommodity: ${p.commodity}\nQuantity: ${kg(p.grams)}\nPrice: ${ugx(p.price_per_kg_ugx)} per kg\nValue: ${ugx(p.gross_ugx)}\nLuba's fee: ${ugx(p.fee_ugx)}\nTotal taken from your wallet: ${ugx(p.total_ugx)}\n\nReceipt: ${p.receipt_ref}\n\nThe produce stays at the hub. It is now yours and appears in your holdings.`,
  }),
  fee_refunded: (p) => ({
    subject: 'A fee has been refunded to you',
    sms: `Luba: a fee of ${ugx(p.amount_ugx)} has been refunded to your wallet.`,
    email: `A fee of ${ugx(p.amount_ugx)} has been refunded to your wallet.`,
  }),
  trade_reversed: (p) => ({
    subject: 'A marketplace trade has been reversed',
    sms: `Luba: your marketplace trade of ${kg(p.grams)} (ref ${p.receipt_ref}) was reversed. Check your wallet and holdings.`,
    email: `Your marketplace trade of ${kg(p.grams)} (reference ${p.receipt_ref}) has been reversed.${reason(p.reason) ? `\n\nReason: ${reason(p.reason)}` : ''}\n\nPlease check your wallet and holdings.`,
  }),
  market_sale_completed: (p) => ({
    subject: `You sold ${kg(p.grams)} of ${p.commodity}`,
    sms: `Luba: sold ${kg(p.grams)} ${p.commodity} at ${ugx(p.price_per_kg_ugx)}/kg. Credited ${ugx(p.net_ugx)}. Ref ${p.receipt_ref}.`,
    email: `Your sale on the Marketplace is complete.\n\nCommodity: ${p.commodity}\nQuantity: ${kg(p.grams)}\nPrice: ${ugx(p.price_per_kg_ugx)} per kg\nCredited to your wallet: ${ugx(p.net_ugx)}\n\nReceipt: ${p.receipt_ref}\n\nAny part of the listing that was not sold has been returned to your available holdings.`,
  }),
  market_offer_declined: (p) => ({
    subject: `Your offer on ${p.commodity} was declined`,
    sms: `Luba: your offer for ${kg(p.grams)} of ${p.commodity} was declined. Nothing was taken from your wallet.`,
    email: `The seller declined your offer for ${kg(p.grams)} of ${p.commodity}. Nothing was taken from your wallet.\n\nYou can make a new offer from the Marketplace while the listing is open.`,
  }),
  market_offer_closed: (p) => ({
    subject: `Your offer on ${p.commodity} has closed`,
    sms: `Luba: your offer for ${kg(p.grams)} of ${p.commodity} has closed because the listing is no longer open. Nothing was taken from your wallet.`,
    email: `Your offer for ${kg(p.grams)} of ${p.commodity} has closed because the listing is no longer open: it was sold, taken down or expired. Nothing was taken from your wallet.\n\nOpen the Marketplace to see what else is for sale.`,
  }),

  // Staff alert for a new Contact-page message. It names the sender and quotes the start of
  // the message but carries no phone or email, so a forwarded alert leaks no contact details.
  enquiry_received: (p) => {
    const topics: Record<string, string> = {
      farmer_supplier: 'a farmer or supplier', investor: 'an investor', bulk_buyer: 'a bulk buyer',
      account_support: 'someone needing account help', other: 'a visitor',
    }
    // The name is whatever a visitor typed and ends up in a subject line: one line, always.
    const name = String(p.name ?? '').replace(/\s+/g, ' ').trim() || 'Someone'
    const who = topics[String(p.topic)] ?? 'a visitor'
    const preview = String(p.preview ?? '').trim()
    return {
      subject: `New enquiry from ${name}`,
      sms: `Luba: new enquiry from ${name}. Open Admin > Enquiries.`,
      email: `${name} (${who}) wrote to us on the Contact page:\n\n${preview.split('\n').map((l) => `> ${l}`).join('\n')}${preview.length >= 200 ? ' …' : ''}\n\nAnswer it in Admin > People > Enquiries. Their contact details are there.`,
    }
  },
  // An admin's answer to a message sent through the Contact page. The sender has no
  // account, so there is no app to point at; the quoted original is what tells them
  // which of their messages this answers. Email only: the dispatcher never gets an
  // SMS row for an enquiry, but a template has to supply both, and this is the line
  // a person would read if one ever did.
  enquiry_reply: (p) => {
    const quoted = String(p.original ?? '').trim().split('\n').map((l) => `> ${l}`).join('\n')
    const name = String(p.name ?? '').trim()
    return {
      subject: 'Our reply to your message',
      sms: 'Luba: we have replied to your message. Please check your email.',
      email: `${name ? `Hello ${name},` : 'Hello,'}\n\n${String(p.reply ?? '').trim()}\n\nYour message to us:\n${quoted}\n\nIf you need anything else, send us another message from the Contact page on our website.`,
    }
  },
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
