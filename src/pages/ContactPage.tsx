import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import CheckCircleOutline from '@mui/icons-material/CheckCircleOutlineOutlined'
import { Alert, Box, Button, Container, Grid, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material'
import { supabase } from '../lib/supabase'
import { useSiteContent } from '../lib/siteContent'
import { SiteFooter, SiteHeader, cream, gold, green, greenMid } from '../components/SiteChrome'
import { ENQUIRY_TOPICS } from '../lib/enquiryTopics'

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const PHONE = /^\+?[0-9][0-9 ()-]{6,19}$/

interface Fields { name: string; email: string; phone: string; topic: string; message: string }
type Errors = Partial<Record<keyof Fields, string>>

/** The same rules the database enforces, so a mistake is caught before anything is sent. */
function check(f: Fields): Errors {
  const e: Errors = {}
  if (!f.name.trim()) e.name = 'Please enter your name'
  const email = f.email.trim()
  const phone = f.phone.trim()
  if (!email && !phone) {
    e.email = 'Give an email address or a phone number so we can reply'
    e.phone = 'Give an email address or a phone number so we can reply'
  } else {
    if (email && !EMAIL.test(email)) e.email = 'That email address does not look right'
    if (phone && !PHONE.test(phone)) e.phone = 'That phone number does not look right'
  }
  if (!f.topic) e.topic = 'Please choose what your enquiry is about'
  if (f.message.trim().length < 10) e.message = 'Please write a little more so we can help (at least 10 characters)'
  else if (f.message.trim().length > 2000) e.message = 'Your message is too long (2000 characters at most)'
  return e
}

/**
 * The public contact page: Luba's contact details (as set on Admin → Website) and a form
 * that reaches the admin Enquiries screen. Anyone can use it, signed in or not.
 *
 * `website` is a trap for bots, not a field: it is hidden from people, and the database
 * silently discards anything that fills it.
 */
export default function ContactPage() {
  const [params] = useSearchParams()
  const { text } = useSiteContent()
  const asked = params.get('topic') ?? ''
  const [fields, setFields] = useState<Fields>({
    name: '', email: '', phone: '', message: '',
    topic: ENQUIRY_TOPICS.some((t) => t.value === asked) ? asked : '',
  })
  const [website, setWebsite] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [sentTo, setSentTo] = useState<string | null>(null)

  const phone = text('contact_phone')
  const email = text('contact_email')
  const whatsappRaw = text('contact_whatsapp')
  const whatsapp = whatsappRaw.replace(/\D/g, '')
  const address = text('contact_address')
  const hasDetails = Boolean(phone || email || whatsapp || address)

  const set = (k: keyof Fields) => (e: { target: { value: string } }) => {
    setFields((f) => ({ ...f, [k]: e.target.value }))
    if (errors[k]) setErrors((x) => ({ ...x, [k]: undefined }))
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (sending) return
    const found = check(fields)
    setErrors(found)
    setFailure(null)
    if (Object.keys(found).length) return
    setSending(true)
    try {
      const { error } = await supabase.rpc('submit_contact_enquiry', {
        _name: fields.name.trim(),
        _email: fields.email.trim() || null,
        _phone: fields.phone.trim() || null,
        _topic: fields.topic,
        _message: fields.message.trim(),
        _website: website || null,
      })
      if (error) setFailure(error.message)
      else setSentTo(fields.name.trim())
    } catch {
      setFailure('We could not send your message. Please check your connection and try again.')
    } finally {
      setSending(false)
    }
  }

  const another = () => {
    setSentTo(null)
    setFields((f) => ({ ...f, message: '' }))
  }

  return (
    <Box sx={{ bgcolor: '#fff', color: '#203128', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <SiteHeader />
      <Box sx={{ bgcolor: green, color: '#fff', py: { xs: 5, md: 7 } }}>
        <Container maxWidth="lg">
          <Typography sx={{ color: '#E8C77D', fontWeight: 800, letterSpacing: '.14em', textTransform: 'uppercase', fontSize: 11, mb: 1.5 }}>
            Contact
          </Typography>
          <Typography component="h1" sx={{ fontFamily: '"Playfair Display", Georgia, serif', fontWeight: 700, fontSize: { xs: '2.1rem', md: '3rem' }, lineHeight: 1.15, mb: 1.5 }}>
            Talk to Luba
          </Typography>
          <Typography sx={{ color: 'rgba(255,255,255,.78)', lineHeight: 1.8, maxWidth: 640 }}>
            Farmer, investor or buyer: tell us what you need and our team will reply using the email or phone number you give us.
          </Typography>
        </Container>
      </Box>

      <Box sx={{ bgcolor: cream, flex: 1, py: { xs: 5, md: 7 } }}>
        <Container maxWidth="lg">
          <Grid container spacing={4}>
            {hasDetails && (
              <Grid size={{ xs: 12, md: 4 }}>
                <Typography component="h2" variant="h5" sx={{ color: green, fontWeight: 700, mb: 2 }}>Reach us directly</Typography>
                <Stack spacing={1.5} sx={{ '& a': { color: greenMid, fontWeight: 600 } }}>
                  {phone && <Typography>Phone: <a href={`tel:${phone.replace(/\s/g, '')}`}>{phone}</a></Typography>}
                  {whatsapp && <Typography>WhatsApp: <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer">{whatsappRaw}</a></Typography>}
                  {email && <Typography>Email: <a href={`mailto:${email}`}>{email}</a></Typography>}
                  {address && <Typography>{address}</Typography>}
                </Stack>
              </Grid>
            )}

            <Grid size={{ xs: 12, md: hasDetails ? 8 : 12 }}>
              <Paper sx={{ p: { xs: 2.5, md: 4 }, border: '1px solid #E8E8DF', borderRadius: 3, maxWidth: hasDetails ? undefined : 720, mx: hasDetails ? undefined : 'auto' }}>
                {sentTo !== null ? (
                  <Stack spacing={2} role="status" sx={{ alignItems: 'flex-start' }}>
                    <CheckCircleOutline sx={{ color: greenMid, fontSize: 40 }} />
                    <Typography component="h2" variant="h5" sx={{ color: green, fontWeight: 700 }}>
                      Thank you{sentTo ? `, ${sentTo}` : ''}. We have your message.
                    </Typography>
                    <Typography color="text.secondary">
                      Our team will reply using the email address or phone number you gave us.
                    </Typography>
                    <Button variant="outlined" onClick={another}>Send another message</Button>
                  </Stack>
                ) : (
                  <Box component="form" onSubmit={(e) => void submit(e)} noValidate>
                    <Stack spacing={2.5}>
                      <Typography component="h2" variant="h5" sx={{ color: green, fontWeight: 700 }}>Send us a message</Typography>
                      {failure && <Alert severity="error" onClose={() => setFailure(null)}>{failure}</Alert>}

                      <TextField select label="What is your enquiry about?" required value={fields.topic} onChange={set('topic')}
                        error={Boolean(errors.topic)} helperText={errors.topic} fullWidth>
                        {ENQUIRY_TOPICS.map((t) => <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>)}
                      </TextField>
                      <TextField label="Your name" required value={fields.name} onChange={set('name')} autoComplete="name"
                        error={Boolean(errors.name)} helperText={errors.name} slotProps={{ htmlInput: { maxLength: 120 } }} fullWidth />
                      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2.5}>
                        <TextField label="Email" type="email" value={fields.email} onChange={set('email')} autoComplete="email"
                          error={Boolean(errors.email)} helperText={errors.email ?? 'Email or phone: at least one'} slotProps={{ htmlInput: { maxLength: 254 } }} fullWidth />
                        <TextField label="Phone or WhatsApp" type="tel" value={fields.phone} onChange={set('phone')} autoComplete="tel"
                          error={Boolean(errors.phone)} helperText={errors.phone ?? 'Include the country code if outside Uganda'} slotProps={{ htmlInput: { maxLength: 20 } }} fullWidth />
                      </Stack>
                      <TextField label="Your message" required multiline minRows={5} value={fields.message} onChange={set('message')}
                        error={Boolean(errors.message)} helperText={errors.message ?? `${fields.message.trim().length}/2000`}
                        slotProps={{ htmlInput: { maxLength: 2000 } }} fullWidth />

                      {/* Bot trap. Off-screen rather than display:none, which some bots skip. */}
                      <Box aria-hidden="true" sx={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
                        <label>Leave this empty
                          <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)}
                            tabIndex={-1} autoComplete="off" data-testid="contact-website" />
                        </label>
                      </Box>

                      <Button type="submit" variant="contained" size="large" disabled={sending}
                        sx={{ bgcolor: gold, color: green, py: 1.4, alignSelf: 'flex-start', px: 4, '&:hover': { bgcolor: '#E8B950' } }}>
                        {sending ? 'Sending…' : 'Send message'}
                      </Button>
                    </Stack>
                  </Box>
                )}
              </Paper>
            </Grid>
          </Grid>
        </Container>
      </Box>
      <SiteFooter />
    </Box>
  )
}
