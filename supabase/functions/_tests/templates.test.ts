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
