import { describe, expect, it } from 'vitest'
import { KNOWN_TEMPLATES, render } from '../_shared/templates.ts'

describe('enquiry_reply template', () => {
  const payload = { name: 'Amina', reply: 'We can supply 5 tonnes monthly.\nA manager will call you.', original: 'I want maize.\nEvery month.' }

  it('is registered, so the dispatcher will send it', () => {
    expect(KNOWN_TEMPLATES).toContain('enquiry_reply')
  })

  it('greets by name, gives the reply, and quotes the original so it is clear what is being answered', () => {
    const m = render('enquiry_reply', 'email', payload)
    expect(m.subject).toBe('Our reply to your message')
    expect(m.body).toContain('Hello Amina,')
    expect(m.body).toContain('We can supply 5 tonnes monthly.\nA manager will call you.')
    expect(m.body).toContain('> I want maize.\n> Every month.')
    expect(m.body.trim().endsWith('— Luba Modern Market')).toBe(true)
  })

  it('still reads properly with no name', () => {
    expect(render('enquiry_reply', 'email', { ...payload, name: '' }).body.startsWith('Hello,\n')).toBe(true)
  })

  it('has an SMS form for completeness, short enough for one segment', () => {
    expect(render('enquiry_reply', 'sms', payload).body.length).toBeLessThanOrEqual(160)
  })
})

describe('enquiry_received template', () => {
  const payload = { name: 'Amina Nakato', topic: 'bulk_buyer', preview: 'I want to buy 5 tonnes of maize.\nEvery month.' }

  it('is registered, so the dispatcher will send it', () => {
    expect(KNOWN_TEMPLATES).toContain('enquiry_received')
  })

  it('names the sender and topic, quotes the start of the message and says where to answer', () => {
    const m = render('enquiry_received', 'email', payload)
    expect(m.subject).toBe('New enquiry from Amina Nakato')
    expect(m.body).toContain('Amina Nakato (a bulk buyer) wrote to us on the Contact page')
    expect(m.body).toContain('> I want to buy 5 tonnes of maize.\n> Every month.')
    expect(m.body).toContain('Admin > People > Enquiries')
  })

  it('marks a preview that was cut at 200 characters', () => {
    expect(render('enquiry_received', 'email', { ...payload, preview: 'x'.repeat(200) }).body).toContain('> ' + 'x'.repeat(200) + ' …')
    expect(render('enquiry_received', 'email', payload).body).not.toContain('…')
  })

  it('keeps the subject on one line whatever the visitor typed as a name', () => {
    const m = render('enquiry_received', 'email', { ...payload, name: 'Eve\r\nBcc: boss@example.com' })
    expect(m.subject).toBe('New enquiry from Eve Bcc: boss@example.com')
    expect(m.subject).not.toMatch(/[\r\n]/)
  })

  it('copes with a missing name or an unknown topic', () => {
    const m = render('enquiry_received', 'email', { name: '', topic: 'whatever', preview: 'hello there friend' })
    expect(m.subject).toBe('New enquiry from Someone')
    expect(m.body).toContain('(a visitor)')
  })

  it('gives the contact details no place to leak: it never mentions an email address or phone number', () => {
    const m = render('enquiry_received', 'email', { ...payload, email: 'secret@example.com', phone: '0772123456' })
    expect(m.body).not.toContain('secret@example.com')
    expect(m.body).not.toContain('0772123456')
  })
})

describe('marketplace templates', () => {
  const offer = { commodity: 'Maize', grams: 40000, price_per_kg_ugx: 1150, net_ugx: 46000, buyer: 'Amina Nakato' }
  const sale = { commodity: 'Maize', grams: 40000, price_per_kg_ugx: 1150, gross_ugx: 46000, fee_ugx: 460, total_ugx: 46460, net_ugx: 46000, receipt_ref: 'LB-261218-000007' }

  it('are all registered, so the dispatcher will send them', () => {
    for (const t of ['market_offer_received', 'market_offer_accepted', 'market_sale_completed', 'market_offer_declined', 'market_offer_closed']) {
      expect(KNOWN_TEMPLATES).toContain(t)
    }
  })

  it('tell a seller who offered, for how much, and what they would receive', () => {
    const m = render('market_offer_received', 'email', offer)
    expect(m.subject).toBe('New offer on your Maize')
    expect(m.body).toContain('Amina Nakato has made an offer')
    expect(m.body).toContain('40 kg')
    expect(m.body).toContain('UGX 46,000')
    expect(m.body).toContain('Nothing moves until you accept')
  })

  it('keep the offer SMS to one segment even with a long buyer name', () => {
    expect(render('market_offer_received', 'sms', offer).body.length).toBeLessThanOrEqual(160)
    const long = render('market_offer_received', 'sms', { ...offer, buyer: 'A'.repeat(200) }).body
    expect(long.length).toBeLessThanOrEqual(200)
    expect(long).not.toContain('A'.repeat(41))
  })

  it('give the buyer what they paid, split into price and fee, with the receipt', () => {
    const m = render('market_offer_accepted', 'email', sale)
    expect(m.body).toContain('Value: UGX 46,000')
    expect(m.body).toContain("Luba's fee: UGX 460")
    expect(m.body).toContain('Total taken from your wallet: UGX 46,460')
    expect(m.body).toContain('Receipt: LB-261218-000007')
    expect(render('market_offer_accepted', 'sms', sale).body).toContain('Ref LB-261218-000007')
  })

  it('give the seller the amount credited and say the unsold part came back', () => {
    const m = render('market_sale_completed', 'email', sale)
    expect(m.body).toContain('Credited to your wallet: UGX 46,000')
    expect(m.body).toContain('returned to your available holdings')
    expect(render('market_sale_completed', 'sms', sale).body.length).toBeLessThanOrEqual(160)
  })

  it('say that nothing was taken when an offer is declined or closes', () => {
    for (const t of ['market_offer_declined', 'market_offer_closed']) {
      expect(render(t, 'sms', { commodity: 'Maize', grams: 10000 }).body).toContain('Nothing was taken from your wallet')
      expect(render(t, 'email', { commodity: 'Maize', grams: 10000 }).body).toContain('Nothing was taken from your wallet')
    }
  })
})

describe('phone_changed template', () => {
  const payload = { old_phone: '•••••••456', new_phone: '•••••••789' }

  it('is registered, so the dispatcher will send it', () => {
    expect(KNOWN_TEMPLATES).toContain('phone_changed')
  })

  it('tells the person by text, in one segment, what it was changed to and what to do if it was not them', () => {
    const m = render('phone_changed', 'sms', payload)
    expect(m.body).toContain('changed to •••••••789')
    expect(m.body).toContain('If this was not you, contact Luba support now')
    expect(m.body.length).toBeLessThanOrEqual(160)
  })

  it('tells them by email both numbers, masked, and that someone else may have access if it was not them', () => {
    const m = render('phone_changed', 'email', payload)
    expect(m.subject).toBe('The phone number on your Luba account was changed')
    expect(m.body).toContain('from •••••••456 to •••••••789')
    expect(m.body).toContain('someone else may have access')
  })

  it('still reads properly when there was no number before', () => {
    const m = render('phone_changed', 'email', { new_phone: '•••••••789' })
    expect(m.body).toContain('(you had none before) to •••••••789')
  })
})
