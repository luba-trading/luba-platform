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
