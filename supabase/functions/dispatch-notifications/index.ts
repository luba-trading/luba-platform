// Sends queued notifications. Call it on a schedule (every minute) and after
// bursts of activity. Only the service role may call it.
//
//   claim_notifications()  ->  render  ->  send  ->  mark_notification_sent / _failed
//
// Database claims split work between overlapping runs. A timed-out claim may be
// retried after 10 minutes even if the provider accepted it: delivery is at-least-once.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { render, type Channel, type Payload } from '../_shared/templates.ts'
import { configuredChannels, sendEmail, sendSms } from '../_shared/providers.ts'

interface Row {
  id: string
  channel: Channel
  to_address: string
  template: string
  payload: Payload
}

const BATCH = 25

Deno.serve(async (req) => {
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  if (req.headers.get('Authorization') !== `Bearer ${serviceKey}`) {
    return new Response('Forbidden', { status: 403 })
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey, {
    auth: { persistSession: false },
  })

  const { data, error } = await db.rpc('claim_notifications', { _limit: BATCH })
  if (error) return Response.json({ error: error.message }, { status: 500 })

  // Always report which channels are live. A run that sends nothing but keeps
  // claiming and failing rows is the failure mode to watch for; the channels
  // block makes "no provider yet" obvious in the cron log.
  const channels = configuredChannels()

  let sent = 0
  let failed = 0
  let unrecorded = 0
  for (const row of (data ?? []) as Row[]) {
    try {
      const msg = render(row.template, row.channel, row.payload)
      const reference = row.channel === 'sms'
        ? await sendSms({ to: row.to_address, body: msg.body })
        : await sendEmail({ to: row.to_address, subject: msg.subject, body: msg.body })
      // The provider accepted the message. Try to record that before a stale claim is retried.
      // If every database write fails, later recovery may still send a duplicate.
      let recordError = ''
      for (let attempt = 0; attempt < 3; attempt++) {
        const { error: e } = await db.rpc('mark_notification_sent', {
          _id: row.id, _provider_reference: reference,
        })
        recordError = e?.message ?? ''
        if (!e) break
      }
      sent++
      if (recordError) {
        // Park it outside the queue: `claim_notifications` never picks up 'failed' rows.
        unrecorded++
        const { error: e } = await db.from('notification_outbox').update({
          status: 'failed', provider_reference: reference,
          last_error: `Delivered, but not recorded: ${recordError}`,
        }).eq('id', row.id)
        if (e) console.error(`notification ${row.id} delivered (${reference}) but not recorded: ${e.message}`)
      }
    } catch (err) {
      failed++
      await db.rpc('mark_notification_failed', {
        _id: row.id, _error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return Response.json({ claimed: (data ?? []).length, sent, failed, unrecorded, channels })
})
