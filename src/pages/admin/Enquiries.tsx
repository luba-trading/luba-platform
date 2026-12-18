import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, LinearProgress,
  MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import { ENQUIRY_TOPIC_NAME } from '../../lib/enquiryTopics'
import type { ContactEnquiry, EnquiryReply, EnquiryStatus } from '../../lib/types'
import { dateTime } from '../../lib/format'

type Via = EnquiryReply['via']

const statusLabel: Record<EnquiryStatus, string> = { new: 'New', answered: 'Answered', closed: 'Closed' }
const statusColor: Record<EnquiryStatus, 'warning' | 'success' | 'default'> = { new: 'warning', answered: 'success', closed: 'default' }
const viaLabel: Record<Via, string> = { email: 'Emailed', phone: 'Phoned', whatsapp: 'WhatsApp' }

/** A wa.me link needs the country code. Local numbers start with 0; Luba's visitors are in Uganda. */
function whatsappLink(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const intl = phone.trim().startsWith('+') ? digits : digits.startsWith('0') ? `256${digits.slice(1)}` : digits
  return `https://wa.me/${intl}`
}

async function loadAll() {
  const { data, error } = await supabase.rpc('list_contact_enquiries', { _status: null })
  return { error: error?.message ?? null, rows: (data ?? []) as ContactEnquiry[] }
}

function ReplyDialog({ enquiry, onClose, onSent }: { enquiry: ContactEnquiry; onClose: () => void; onSent: () => void }) {
  const choices: { value: Via; label: string }[] = [
    ...(enquiry.email ? [{ value: 'email' as Via, label: `Send an email to ${enquiry.email}` }] : []),
    ...(enquiry.phone ? [
      { value: 'phone' as Via, label: `I phoned ${enquiry.phone}` },
      { value: 'whatsapp' as Via, label: `I replied on WhatsApp (${enquiry.phone})` },
    ] : []),
  ]
  const [via, setVia] = useState<Via>(choices[0]?.value ?? 'email')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async () => {
    setBusy(true); setError(null)
    const { error: e } = await supabase.rpc('reply_to_contact_enquiry', { _enquiry_id: enquiry.id, _body: body.trim(), _via: via })
    setBusy(false)
    if (e) { setError(e.message); return }
    onSent()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Answer {enquiry.name}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'action.hover' }}>
            <Typography variant="caption" color="text.secondary">They wrote</Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{enquiry.message}</Typography>
          </Paper>
          <TextField select label="How are you answering?" value={via} onChange={(e) => setVia(e.target.value as Via)} fullWidth>
            {choices.map((c) => <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>)}
          </TextField>
          <TextField label={via === 'email' ? 'Your reply' : 'What you told them'} value={body} onChange={(e) => setBody(e.target.value)}
            multiline minRows={5} fullWidth autoFocus slotProps={{ htmlInput: { maxLength: 2000 } }}
            helperText={via === 'email'
              ? `Emailed to ${enquiry.email}, with their message quoted underneath.`
              : 'This only records the conversation. Nothing is sent from here.'} />
          {via === 'email' && (
            <Alert severity="info">
              Email goes out through the notification queue. If the email provider is not set up yet, the reply stays queued and
              shows under Notification problems; it is saved here either way.
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" onClick={() => void send()} disabled={busy || !body.trim()}>
          {via === 'email' ? 'Send reply' : 'Record answer'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}

/**
 * Messages sent through the public Contact page. Admins answer here: an email reply is
 * queued like any other notification, and a call or WhatsApp is recorded so the next admin
 * can see the person has been spoken to.
 */
export default function Enquiries() {
  const [rows, setRows] = useState<ContactEnquiry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [show, setShow] = useState<'open' | 'closed'>('open')
  const [replying, setReplying] = useState<ContactEnquiry | null>(null)

  const apply = (d: Awaited<ReturnType<typeof loadAll>>) => { setError(d.error); setRows(d.rows); setLoading(false) }
  const reload = useCallback(async () => { setLoading(true); apply(await loadAll()) }, [])
  useEffect(() => {
    let active = true
    void loadAll().then((d) => { if (active) apply(d) })
    return () => { active = false }
  }, [])

  const setStatus = async (e: ContactEnquiry, status: 'closed' | 'open') => {
    const { error: err } = await supabase.rpc('set_contact_enquiry_status', { _enquiry_id: e.id, _status: status })
    if (err) { setError(err.message); return }
    void reload()
  }

  const open = rows.filter((r) => r.status !== 'closed')
  const closed = rows.filter((r) => r.status === 'closed')
  const shown = show === 'open' ? open : closed

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error" onClose={() => setError(null)}>{error}</Alert>}

      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="h3" component="h2">Enquiries</Typography>
          <Typography color="text.secondary">Messages sent from the public Contact page. Every active platform admin is emailed when one arrives. The latest 200 are shown.</Typography>
        </Box>
        <ToggleButtonGroup exclusive size="small" value={show} onChange={(_, v: 'open' | 'closed' | null) => { if (v) setShow(v) }} aria-label="Which enquiries to show">
          <ToggleButton value="open">Open ({open.length})</ToggleButton>
          <ToggleButton value="closed">Closed ({closed.length})</ToggleButton>
        </ToggleButtonGroup>
      </Stack>

      {!loading && !error && shown.length === 0 && (
        <Paper sx={{ p: 3 }}>
          <Typography color="text.secondary">{show === 'open' ? 'No open enquiries.' : 'No closed enquiries.'}</Typography>
        </Paper>
      )}

      {shown.map((e) => (
        <Paper key={e.id} component="article" aria-label={`Enquiry from ${e.name}`} sx={{ p: 2.5 }}>
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
              <Typography sx={{ fontWeight: 700, flex: 1, minWidth: 160 }}>{e.name}</Typography>
              <Chip size="small" variant="outlined" label={ENQUIRY_TOPIC_NAME[e.topic] ?? e.topic} />
              {e.from_member && <Chip size="small" variant="outlined" label="Signed-in member" />}
              <Chip size="small" color={statusColor[e.status]} label={statusLabel[e.status]} />
            </Stack>

            <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: 'wrap' }}>
              <Typography variant="body2" color="text.secondary">{dateTime(e.created_at)}</Typography>
              {e.email && <Typography variant="body2"><a href={`mailto:${e.email}`}>{e.email}</a></Typography>}
              {e.phone && (
                <Typography variant="body2">
                  <a href={`tel:${e.phone.replace(/[^\d+]/g, '')}`}>{e.phone}</a>
                  {' · '}
                  <a href={whatsappLink(e.phone)} target="_blank" rel="noreferrer">WhatsApp</a>
                </Typography>
              )}
            </Stack>

            <Typography sx={{ whiteSpace: 'pre-wrap' }}>{e.message}</Typography>

            {e.replies.length > 0 && (
              <>
                <Divider />
                <Stack spacing={1.5}>
                  {e.replies.map((r) => (
                    <Box key={r.id} sx={{ pl: 1.5, borderLeft: '3px solid', borderColor: 'divider' }}>
                      <Typography variant="caption" color="text.secondary">
                        {viaLabel[r.via]} by {r.by} · {dateTime(r.created_at)}
                      </Typography>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{r.body}</Typography>
                    </Box>
                  ))}
                </Stack>
              </>
            )}

            <Stack direction="row" spacing={1}>
              {e.status !== 'closed' && <Button variant="contained" onClick={() => setReplying(e)}>Answer</Button>}
              {e.status !== 'closed'
                ? <Button onClick={() => void setStatus(e, 'closed')}>Close</Button>
                : <Button onClick={() => void setStatus(e, 'open')}>Reopen</Button>}
            </Stack>
          </Stack>
        </Paper>
      ))}

      {replying && (
        <ReplyDialog enquiry={replying} onClose={() => setReplying(null)} onSent={() => { setReplying(null); void reload() }} />
      )}
    </Stack>
  )
}
