// Delivery providers. One function per channel; each returns the provider's
// own message reference, or throws. A throw makes the dispatcher retry with
// backoff and, after the attempt limit, leave the row `failed` for a person to
// look at (see public.notification_outbox_problems).
//
// What is wired:
//   EMAIL  ready. Pick a provider with environment variables only, no code
//          change: `resend` (default) or a generic JSON `webhook`.
//   SMS    no provider yet. Uganda needs a registered sender ID and a local
//          aggregator; until one is chosen `sendSms` throws, so messages stay
//          queued and visible instead of disappearing.
//
// Required secrets (`supabase secrets set NAME=value`):
//   Resend:  RESEND_API_KEY, LUBA_EMAIL_FROM
//   Webhook: EMAIL_WEBHOOK_URL, EMAIL_WEBHOOK_TOKEN (optional)
//   SMS:     SMS_PROVIDER=webhook, SMS_WEBHOOK_URL, SMS_WEBHOOK_TOKEN (optional)
//
// Never hardcode a key, and never put the service-role key in here: this file
// runs server-side only.

export interface Message { to: string; subject?: string; body: string }
export type Sender = (msg: Message) => Promise<string>

const env = (name: string): string => (Deno.env.get(name) ?? '').trim()

/** Reads a JSON body or throws with enough detail to fix the call. */
async function postJson(url: string, headers: Record<string, string>, body: unknown): Promise<{ id: string }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) {
    // Keep it short: this string ends up in notification_outbox.last_error.
    throw new Error(`${new URL(url).host} responded ${res.status}: ${text.slice(0, 300)}`)
  }
  try {
    return JSON.parse(text) as { id: string }
  } catch {
    return { id: '' }
  }
}

// Email bodies are plain text from templates.ts. Wrapping them keeps the line
// breaks that make a receipt readable, without pretending to be HTML email.
const asHtml = (body: string) =>
  `<div style="font-family:system-ui,-apple-system,'Segoe UI',sans-serif;font-size:15px;line-height:1.5;white-space:pre-wrap">${
    body.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] ?? c))
  }</div>`

export const sendEmail: Sender = async (msg) => {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(msg.to)) {
    throw new Error(`Not an email address: ${msg.to}`)
  }

  const provider = env('EMAIL_PROVIDER') || 'resend'

  if (provider === 'resend') {
    const key = env('RESEND_API_KEY')
    const from = env('LUBA_EMAIL_FROM')
    if (!key) throw new Error('Email not configured: set RESEND_API_KEY and LUBA_EMAIL_FROM')
    if (!from) throw new Error('Email not configured: set LUBA_EMAIL_FROM to a verified sender')
    const out = await postJson('https://api.resend.com/emails', { Authorization: `Bearer ${key}` }, {
      from,
      to: [msg.to],
      subject: msg.subject ?? 'Luba Modern Market',
      text: msg.body,
      html: asHtml(msg.body),
    })
    return out.id || 'resend'
  }

  if (provider === 'webhook') {
    const url = env('EMAIL_WEBHOOK_URL')
    if (!url) throw new Error('Email not configured: set EMAIL_WEBHOOK_URL, or EMAIL_PROVIDER=resend')
    const token = env('EMAIL_WEBHOOK_TOKEN')
    const out = await postJson(url, token ? { Authorization: `Bearer ${token}` } : {}, {
      channel: 'email', to: msg.to, subject: msg.subject, text: msg.body, html: asHtml(msg.body),
    })
    return out.id || 'webhook'
  }

  throw new Error(`Unknown EMAIL_PROVIDER "${provider}" (expected "resend" or "webhook")`)
}

export const sendSms: Sender = async (msg) => {
  const provider = env('SMS_PROVIDER')

  // No provider chosen. Say so plainly: the message stays queued and the row
  // shows this text, which is far better than a silent drop.
  if (!provider) {
    throw new Error('SMS provider not configured: choose an aggregator, then set SMS_PROVIDER=webhook and SMS_WEBHOOK_URL')
  }

  if (provider === 'webhook') {
    const url = env('SMS_WEBHOOK_URL')
    if (!url) throw new Error('SMS not configured: set SMS_WEBHOOK_URL')
    const token = env('SMS_WEBHOOK_TOKEN')
    const out = await postJson(url, token ? { Authorization: `Bearer ${token}` } : {}, {
      channel: 'sms', to: msg.to, text: msg.body,
    })
    return out.id || 'webhook'
  }

  throw new Error(`Unknown SMS_PROVIDER "${provider}" (expected "webhook")`)
}

/** Which channels can actually send right now; the dispatcher logs it. */
export function configuredChannels(): { sms: boolean; email: boolean } {
  const sms = !!env('SMS_PROVIDER') && (env('SMS_PROVIDER') !== 'webhook' || !!env('SMS_WEBHOOK_URL'))
  const provider = env('EMAIL_PROVIDER') || 'resend'
  const email = provider === 'webhook'
    ? !!env('EMAIL_WEBHOOK_URL')
    : !!env('RESEND_API_KEY') && !!env('LUBA_EMAIL_FROM')
  return { sms, email }
}
