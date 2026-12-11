// Delivery providers. One function per channel; each returns the provider's own
// message reference, or throws. A throw makes the dispatcher retry with backoff
// and, after the attempt limit, leave the row `failed` for a person to look at.
//
// The SMS and email providers are NOT chosen yet (see docs/BUSINESS_DECISIONS.md §14).
// Until they are, both throw, so messages stay queued and visible instead of being
// dropped. To add a provider: implement the function below and read its credentials
// from Deno.env (set with `supabase secrets set`). Never hardcode keys.

export interface Message { to: string; subject?: string; body: string }

export type Sender = (msg: Message) => Promise<string>

export const sendSms: Sender = async () => {
  throw new Error('SMS provider not configured')
}

export const sendEmail: Sender = async () => {
  throw new Error('Email provider not configured')
}
