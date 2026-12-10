import { useCallback, useEffect, useState } from 'react'
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, LinearProgress, Paper, Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../../lib/supabase'
import ProofDialog from './ProofDialog'
import type { AdminKycSubmission, KycDocumentType } from '../../lib/types'

const dateTime = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium', timeStyle: 'short' })
const dateOnly = new Intl.DateTimeFormat('en-UG', { dateStyle: 'medium' })
const RECENT_LIMIT = 20

const SELECT =
  'id, status, applicant_type, full_legal_name, date_of_birth, nin, national_id_card_number, ' +
  'passport_number, phone, email, physical_address, next_of_kin_name, next_of_kin_phone, ' +
  'organisation_name, organisation_registration_number, organisation_tin, nira_verification_id, ' +
  'review_note, created_at, reviewed_at, ' +
  'documents:kyc_documents(id, document_type, storage_path)'

const DOC_LABEL: Record<KycDocumentType, string> = {
  national_id_front: 'National ID, front',
  national_id_back: 'National ID, back',
  passport_bio_page: 'Passport photo page',
  selfie: 'Selfie holding ID',
  proof_of_address: 'Proof of address',
  certificate_of_incorporation: 'Certificate of incorporation',
  other: 'Other document',
}

type Viewing = { path: string; title: string }

async function loadSubmissions() {
  const [p, r] = await Promise.all([
    supabase.from('kyc_submissions').select(SELECT)
      .eq('status', 'pending').order('created_at', { ascending: true }),
    supabase.from('kyc_submissions').select(SELECT)
      .neq('status', 'pending').order('reviewed_at', { ascending: false }).limit(RECENT_LIMIT),
  ])
  return {
    error: (p.error ?? r.error)?.message ?? null,
    pending: (p.data ?? []) as unknown as AdminKycSubmission[],
    recent: (r.data ?? []) as unknown as AdminKycSubmission[],
  }
}

const idSummary = (s: AdminKycSubmission) =>
  s.nin ? `NIN ${s.nin}` : s.passport_number ? `Passport ${s.passport_number}` : 'No ID number'

export default function Kyc() {
  const [pending, setPending] = useState<AdminKycSubmission[]>([])
  const [recent, setRecent] = useState<AdminKycSubmission[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [viewing, setViewing] = useState<Viewing | null>(null)
  const [reviewing, setReviewing] = useState<AdminKycSubmission | null>(null)

  const reload = useCallback(async () => {
    const data = await loadSubmissions()
    setError(data.error)
    setPending(data.pending)
    setRecent(data.recent)
    setLoading(false)
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      const data = await loadSubmissions()
      if (!active) return
      setError(data.error)
      setPending(data.pending)
      setRecent(data.recent)
      setLoading(false)
    }
    void load()
    return () => { active = false }
  }, [])

  const org = (s: AdminKycSubmission) => (s.applicant_type === 'corporate' ? s.organisation_name : null)

  return (
    <Stack spacing={3}>
      {loading && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <section>
        <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Identity checks to review</Typography>
        {pending.length === 0 && !loading ? (
          <Paper sx={{ p: 3 }}><Typography color="text.secondary">No submissions are waiting.</Typography></Paper>
        ) : (
          <Paper>
            {pending.map((s, i) => (
              <Box key={s.id}>
                {i > 0 && <Divider />}
                <Stack spacing={1.5} sx={{ p: 2 }}>
                  <Box>
                    <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }} useFlexGap>
                      <Typography sx={{ fontWeight: 600 }}>{org(s) ?? s.full_legal_name}</Typography>
                      <Chip size="small" variant="outlined"
                        label={s.applicant_type === 'corporate' ? 'Company' : 'Individual'} />
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {[s.email, s.phone].filter(Boolean).join(' · ')}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                      {idSummary(s)} · submitted {dateTime.format(new Date(s.created_at))}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Button variant="outlined" size="small" onClick={() => setReviewing(s)}>
                      Review
                    </Button>
                  </Stack>
                </Stack>
              </Box>
            ))}
          </Paper>
        )}
      </section>

      {recent.length > 0 && (
        <section>
          <Typography variant="h3" component="h2" sx={{ mb: 1.5 }}>Recently decided</Typography>
          <Paper>
            {recent.map((s, i) => (
              <Box key={s.id}>
                {i > 0 && <Divider />}
                <Stack direction="row" spacing={2} sx={{ p: 2, alignItems: 'center' }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600 }}>{org(s) ?? s.full_legal_name}</Typography>
                    <Typography variant="body2" color="text.secondary" noWrap>
                      {idSummary(s)}
                      {s.reviewed_at ? ` · ${dateTime.format(new Date(s.reviewed_at))}` : ''}
                    </Typography>
                    {s.nira_verification_id && (
                      <Typography variant="body2" color="text.secondary">NIRA ID {s.nira_verification_id}</Typography>
                    )}
                    {s.review_note && <Typography variant="body2" color="text.secondary">{s.review_note}</Typography>}
                  </Box>
                  <Chip size="small" label={s.status === 'approved' ? 'Approved' : 'Rejected'}
                    color={s.status === 'approved' ? 'success' : 'error'} />
                </Stack>
              </Box>
            ))}
          </Paper>
        </section>
      )}

      {viewing && (
        <ProofDialog bucket="kyc-documents" path={viewing.path} title={viewing.title}
          onClose={() => setViewing(null)} />
      )}

      {reviewing && (
        <ReviewDialog submission={reviewing}
          onView={(v) => setViewing(v)}
          onClose={() => setReviewing(null)}
          onDone={() => { setReviewing(null); void reload() }}
          onStale={() => void reload()} />
      )}
    </Stack>
  )
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography sx={{ wordBreak: 'break-word' }}>{value}</Typography>
    </Box>
  )
}

interface ReviewProps {
  submission: AdminKycSubmission
  onView: (v: Viewing) => void
  onClose: () => void
  onDone: () => void
  /** The submission was already decided elsewhere: refresh the queue behind the dialog. */
  onStale: () => void
}

// Mounted only while open so each review starts with a clean form.
function ReviewDialog({ submission: s, onView, onClose, onDone, onStale }: ReviewProps) {
  const [mode, setMode] = useState<'approve' | 'reject' | null>(null)
  const [note, setNote] = useState('')
  const [nira, setNira] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const approve = mode === 'approve'
  const noteMissing = mode === 'reject' && note.trim() === ''

  const submit = async () => {
    if (!mode) return
    setBusy(true)
    setError(null)
    const { error: rpcError } = await supabase.rpc('review_kyc', {
      _submission_id: s.id,
      _approve: approve,
      _note: note.trim() || null,
      _nira_verification_id: approve && nira.trim() ? nira.trim() : null,
    })
    setBusy(false)
    if (rpcError) {
      if (/already/i.test(rpcError.message)) onStale()
      return setError(rpcError.message)
    }
    onDone()
  }

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Review identity check</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Chip size="small" sx={{ alignSelf: 'flex-start' }}
            label={s.applicant_type === 'corporate' ? 'Company or organisation' : 'Individual'} />

          {s.applicant_type === 'corporate' && (
            <>
              <Detail label="Organisation" value={s.organisation_name} />
              <Detail label="Registration number" value={s.organisation_registration_number} />
              <Detail label="TIN" value={s.organisation_tin} />
              <Divider />
            </>
          )}

          <Detail label={s.applicant_type === 'corporate' ? 'Representative’s full legal name' : 'Full legal name'}
            value={s.full_legal_name} />
          <Detail label="Date of birth" value={dateOnly.format(new Date(s.date_of_birth))} />
          <Detail label="NIN" value={s.nin} />
          <Detail label="ID card number" value={s.national_id_card_number} />
          <Detail label="Passport number" value={s.passport_number} />
          <Detail label="Email" value={s.email} />
          <Detail label="Phone" value={s.phone} />
          <Detail label="Physical address" value={s.physical_address} />
          <Detail label="Next of kin" value={`${s.next_of_kin_name} · ${s.next_of_kin_phone}`} />

          <Divider />
          <Typography sx={{ fontWeight: 600 }}>Documents</Typography>
          {s.documents.map((d) => (
            <Stack key={d.id} direction="row" spacing={2} sx={{ alignItems: 'center' }}>
              <Typography sx={{ flex: 1 }}>{DOC_LABEL[d.document_type]}</Typography>
              <Button size="small" variant="outlined"
                onClick={() => onView({ path: d.storage_path, title: `${s.full_legal_name} · ${DOC_LABEL[d.document_type]}` })}>
                View
              </Button>
            </Stack>
          ))}

          <Divider />
          {mode === null && (
            <Alert severity="info">
              Check the documents match the details above and verify the NIN with NIRA before approving.
            </Alert>
          )}
          {approve && (
            <>
              <Alert severity="warning">
                Approving lets this investor trade{s.applicant_type === 'corporate' ? ' and grants the corporate investor role' : ''}.
                The NIN or passport number can then not be verified on any other account.
              </Alert>
              <TextField label="NIRA verification ID (optional)" value={nira}
                onChange={(e) => setNira(e.target.value)} disabled={busy} />
              <TextField label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
            </>
          )}
          {mode === 'reject' && (
            <TextField label="Reason for rejecting" value={note} onChange={(e) => setNote(e.target.value)}
              helperText="The investor will see this, so tell them what to fix."
              multiline minRows={2} autoFocus disabled={busy} />
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        {mode === null ? (
          <>
            <Button color="error" onClick={() => setMode('reject')}>Reject</Button>
            <Button variant="contained" onClick={() => setMode('approve')}>Approve</Button>
          </>
        ) : (
          <>
            <Button onClick={() => { setMode(null); setError(null) }} disabled={busy}>Back</Button>
            <Button variant="contained" color={approve ? 'primary' : 'error'} onClick={() => void submit()}
              disabled={busy || noteMissing}>
              {busy ? 'Saving…' : approve ? 'Confirm approval' : 'Confirm rejection'}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  )
}
