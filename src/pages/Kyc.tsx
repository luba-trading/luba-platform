import { useEffect, useRef, useState } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import {
  Alert, Box, Button, FormControlLabel, LinearProgress, Paper, Radio, RadioGroup,
  Stack, TextField, Typography,
} from '@mui/material'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthProvider'
import type { KycApplicantType, KycDocumentType, KycSubmissionSummary } from '../lib/types'

// Must match the kyc-documents bucket limits (migration 20261210140000_kyc).
const MAX_BYTES = 10 * 1024 * 1024
const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']

type IdKind = 'nin' | 'passport'
type Files = Partial<Record<KycDocumentType, File>>

// Mirrors the checks in submit_kyc. The database stays the authority;
// these only save the investor a round trip.
const NIN_RE = /^[A-Z0-9]{14}$/
const PASSPORT_RE = /^[A-Z0-9]{6,12}$/
const PHONE_RE = /^\+?[0-9]{9,15}$/
const normalise = (v: string) => v.replace(/\s/g, '').toUpperCase()

/**
 * The investor's own phone, as submit_kyc stores it: digits with country
 * code and no '+' (256772123456). Local Ugandan numbers (0772…, 772…) get
 * 256. Returns null when the number is not valid.
 */
function normalisePhone(v: string): string | null {
  let d = v.replace(/\D/g, '')
  if (/^07\d{8}$/.test(d)) d = `256${d.slice(1)}`
  else if (/^7\d{8}$/.test(d)) d = `256${d}`
  if (!/^[1-9]\d{8,14}$/.test(d)) return null
  if (d.startsWith('256') && d.length !== 12) return null
  return d
}

/** Latest date of birth that is still 18 or older, as yyyy-mm-dd for the date input. */
function latestAdultBirthDate() {
  const d = new Date()
  d.setFullYear(d.getFullYear() - 18)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

interface DocSlotProps {
  label: string
  hint?: string
  required?: boolean
  file: File | undefined
  disabled: boolean
  onPick: (file: File | undefined) => void
}

function DocSlot({ label, hint, required, file, disabled, onPick }: DocSlotProps) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <Box>
      <input
        ref={input} type="file" hidden accept={ALLOWED.join(',')}
        onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = '' }}
      />
      <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 600 }}>{label}{required ? '' : ' (optional)'}</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>
            {file ? file.name : hint ?? 'JPG, PNG, WebP or PDF, up to 10 MB.'}
          </Typography>
        </Box>
        <Button variant="outlined" size="small" disabled={disabled} onClick={() => input.current?.click()}>
          {file ? 'Change' : 'Upload'}
        </Button>
      </Stack>
    </Box>
  )
}

export default function Kyc() {
  const { session, profile, refreshProfile } = useAuth()
  const userId = session?.user.id
  const status = profile?.kyc_status

  const [lastDecision, setLastDecision] = useState<KycSubmissionSummary | null>(null)

  const [applicant, setApplicant] = useState<KycApplicantType>('individual')
  const [idKind, setIdKind] = useState<IdKind>('nin')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [dob, setDob] = useState('')
  const [nin, setNin] = useState('')
  const [cardNumber, setCardNumber] = useState('')
  const [passport, setPassport] = useState('')
  const [address, setAddress] = useState('')
  const [kinName, setKinName] = useState('')
  const [kinPhone, setKinPhone] = useState('')
  const [orgName, setOrgName] = useState('')
  const [orgReg, setOrgReg] = useState('')
  const [orgTin, setOrgTin] = useState('')
  const [files, setFiles] = useState<Files>({})

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)

  // After a rejection, show the reviewer's reason so the investor knows what to fix.
  useEffect(() => {
    if (!userId || status !== 'rejected') return
    void supabase.from('kyc_submissions')
      .select('id, status, review_note, created_at')
      .eq('investor_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle()
      .then(({ data }) => setLastDecision((data as KycSubmissionSummary | null) ?? null))
  }, [userId, status])

  const setFile = (type: KycDocumentType) => (file: File | undefined) => {
    setError(null)
    if (!file) return
    if (!ALLOWED.includes(file.type)) return setError('Upload a JPG, PNG, WebP or PDF file.')
    if (file.size > MAX_BYTES) return setError('A file is larger than 10 MB.')
    setFiles((prev) => ({ ...prev, [type]: file }))
  }

  const corporate = applicant === 'corporate'
  const idDocType: KycDocumentType = idKind === 'nin' ? 'national_id_front' : 'passport_bio_page'

  const ninValue = normalise(nin)
  const passportValue = normalise(passport)
  const idNumberValid = idKind === 'nin' ? NIN_RE.test(ninValue) : PASSPORT_RE.test(passportValue)
  const kinPhoneValue = kinPhone.replace(/[\s-]/g, '')
  // Investors who signed in by email have no phone on their profile yet.
  const needsPhone = !profile?.phone
  const phoneValue = normalisePhone(phone)

  // Everything still blocking the button, in the order the page asks for it, so the
  // investor is told what to fix instead of facing a button that will not respond.
  const tooYoung = dob !== '' && dob > latestAdultBirthDate()
  const missing = [
    fullName.trim().length < 3 && (corporate ? 'Representative’s full legal name' : 'Full legal name'),
    dob === '' && (corporate ? 'Representative’s date of birth' : 'Date of birth'),
    tooYoung && 'A date of birth that makes you 18 or older',
    needsPhone && phoneValue === null && 'Your phone number',
    address.trim().length < 5 && 'Physical address',
    corporate && orgName.trim() === '' && 'Organisation name',
    corporate && orgReg.trim() === '' && 'Registration number',
    corporate && !files.certificate_of_incorporation && 'Certificate of incorporation (upload)',
    !idNumberValid && (idKind === 'nin' ? 'NIN (14 letters and numbers)' : 'Passport number (6 to 12 letters and numbers)'),
    !files[idDocType] && (idKind === 'nin' ? 'National ID, front (upload)' : 'Passport photo page (upload)'),
    kinName.trim().length < 3 && 'Next of kin’s name',
    !PHONE_RE.test(kinPhoneValue) && 'Next of kin’s phone number',
  ].filter((m): m is string => typeof m === 'string')
  const ready = missing.length === 0

  const submit = async () => {
    if (!userId) return
    setBusy(true)
    setError(null)

    // Only send the documents that apply to the chosen ID type and applicant type.
    const relevant: KycDocumentType[] = [
      idKind === 'nin' ? 'national_id_front' : 'passport_bio_page',
      ...(idKind === 'nin' ? (['national_id_back'] as const) : []),
      'selfie', 'proof_of_address',
      ...(corporate ? (['certificate_of_incorporation'] as const) : []),
    ]

    const uploaded: { type: KycDocumentType; path: string }[] = []
    for (const type of relevant) {
      const file = files[type]
      if (!file) continue
      // Unique name, never upsert: uploaded evidence is immutable.
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80)
      const path = `${userId}/${crypto.randomUUID()}-${safeName}`
      const up = await supabase.storage.from('kyc-documents').upload(path, file, {
        contentType: file.type, upsert: false,
      })
      if (up.error) {
        setBusy(false)
        return setError(`Could not upload ${file.name}: ${up.error.message}`)
      }
      uploaded.push({ type, path })
    }

    const { error: rpcError } = await supabase.rpc('submit_kyc', {
      _full_legal_name: fullName.trim(),
      _date_of_birth: dob,
      _physical_address: address.trim(),
      _next_of_kin_name: kinName.trim(),
      _next_of_kin_phone: kinPhoneValue,
      _documents: uploaded,
      _nin: idKind === 'nin' ? ninValue : null,
      _national_id_card_number: idKind === 'nin' && cardNumber.trim() ? cardNumber.trim() : null,
      _passport_number: idKind === 'passport' ? passportValue : null,
      _applicant_type: applicant,
      _organisation_name: corporate ? orgName.trim() : null,
      _organisation_registration_number: corporate ? orgReg.trim() : null,
      _organisation_tin: corporate && orgTin.trim() ? orgTin.trim() : null,
      _phone: needsPhone ? phoneValue : null,
    })
    setBusy(false)
    if (rpcError) return setError(rpcError.message)
    setSubmitted(true)
    await refreshProfile()
  }

  if (!profile) return <LinearProgress />

  if (status === 'approved') {
    return (
      <Stack spacing={2}>
        <Typography variant="h2">Identity verification</Typography>
        <Alert severity="success">Your identity is verified. You can buy and sell produce.</Alert>
        <Box><Button component={RouterLink} to="/market" variant="contained">Go to the market</Button></Box>
      </Stack>
    )
  }

  if (status === 'pending' || submitted) {
    return (
      <Stack spacing={2}>
        <Typography variant="h2">Identity verification</Typography>
        <Alert severity="info">
          Thank you. Your documents are being reviewed. You can trade once they are approved.
        </Alert>
        <Box><Button component={RouterLink} to="/" variant="outlined">Back to home</Button></Box>
      </Stack>
    )
  }

  return (
    <Stack spacing={3}>
      <div>
        <Typography variant="h2">Verify your identity</Typography>
        <Typography color="text.secondary">
          We check your identity before you can trade. Your documents are stored privately and only
          our review team can see them.
        </Typography>
      </div>

      {status === 'rejected' && (
        <Alert severity="warning">
          Your last submission was not approved.
          {lastDecision?.review_note ? ` Reason: ${lastDecision.review_note}` : ''} Please correct
          it and submit again.
        </Alert>
      )}

      <Paper sx={{ p: 2.5 }}>
        <Stack spacing={2.5}>
          <Typography variant="h3" component="h2">About you</Typography>
          <RadioGroup row value={applicant} onChange={(e) => setApplicant(e.target.value as KycApplicantType)}>
            <FormControlLabel value="individual" control={<Radio />} label="Individual" disabled={busy} />
            <FormControlLabel value="corporate" control={<Radio />} label="Company or organisation" disabled={busy} />
          </RadioGroup>

          {corporate && (
            <Typography variant="body2" color="text.secondary">
              For a company, the details in this section are for the person applying on its
              behalf. The organisation’s own details come next.
            </Typography>
          )}

          <TextField label={corporate ? 'Representative’s full legal name' : 'Full legal name'}
            value={fullName} onChange={(e) => setFullName(e.target.value)}
            helperText={corporate ? 'Exactly as it appears on their ID.' : 'Exactly as it appears on your ID.'} disabled={busy} />
          <TextField label={corporate ? 'Representative’s date of birth' : 'Date of birth'} type="date" value={dob} onChange={(e) => setDob(e.target.value)}
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: latestAdultBirthDate() } }}
            error={dob !== '' && dob > latestAdultBirthDate()}
            helperText={dob !== '' && dob > latestAdultBirthDate() ? 'You must be 18 or older to invest.' : ' '}
            disabled={busy} />
          {needsPhone && (
            <TextField label="Your phone number" value={phone} onChange={(e) => setPhone(e.target.value)}
              inputMode="tel" autoComplete="tel"
              error={phone !== '' && phoneValue === null}
              helperText={phone !== '' && phoneValue === null
                ? 'Enter a Ugandan number like 0772 123456, or include the country code, like +254 712 345678.'
                : 'We use this to reach you about your account, deposits and withdrawals.'}
              disabled={busy} />
          )}
          <TextField label="Physical address" value={address} onChange={(e) => setAddress(e.target.value)}
            multiline minRows={2} disabled={busy} />
        </Stack>
      </Paper>

      {corporate && (
        <Paper sx={{ p: 2.5 }}>
          <Stack spacing={2.5}>
            <Typography variant="h3" component="h2">Organisation</Typography>
            <TextField label="Organisation name" value={orgName} onChange={(e) => setOrgName(e.target.value)} disabled={busy} />
            <TextField label="Registration number" value={orgReg} onChange={(e) => setOrgReg(e.target.value)} disabled={busy} />
            <TextField label="TIN (optional)" value={orgTin} onChange={(e) => setOrgTin(e.target.value)} disabled={busy} />
            <DocSlot label="Certificate of incorporation" required file={files.certificate_of_incorporation}
              disabled={busy} onPick={setFile('certificate_of_incorporation')} />
          </Stack>
        </Paper>
      )}

      <Paper sx={{ p: 2.5 }}>
        <Stack spacing={2.5}>
          <Typography variant="h3" component="h2">{corporate ? 'Representative’s ID' : 'Your ID'}</Typography>
          <RadioGroup row value={idKind} onChange={(e) => setIdKind(e.target.value as IdKind)}>
            <FormControlLabel value="nin" control={<Radio />} label="National ID (NIN)" disabled={busy} />
            <FormControlLabel value="passport" control={<Radio />} label="Passport" disabled={busy} />
          </RadioGroup>

          {idKind === 'nin' ? (
            <>
              <TextField label="NIN" value={nin} onChange={(e) => setNin(e.target.value)}
                error={nin !== '' && !NIN_RE.test(ninValue)}
                helperText={nin !== '' && !NIN_RE.test(ninValue) ? 'A NIN is 14 letters and numbers.' : ' '}
                disabled={busy} />
              <TextField label="ID card number (optional)" value={cardNumber}
                onChange={(e) => setCardNumber(e.target.value)} disabled={busy} />
              <DocSlot label="National ID, front" required file={files.national_id_front}
                disabled={busy} onPick={setFile('national_id_front')} />
              <DocSlot label="National ID, back" file={files.national_id_back}
                disabled={busy} onPick={setFile('national_id_back')} />
            </>
          ) : (
            <>
              <TextField label="Passport number" value={passport} onChange={(e) => setPassport(e.target.value)}
                error={passport !== '' && !PASSPORT_RE.test(passportValue)}
                helperText={passport !== '' && !PASSPORT_RE.test(passportValue) ? 'Enter 6 to 12 letters and numbers.' : ' '}
                disabled={busy} />
              <DocSlot label="Passport photo page" required file={files.passport_bio_page}
                disabled={busy} onPick={setFile('passport_bio_page')} />
            </>
          )}

          <DocSlot label="Selfie holding your ID" file={files.selfie}
            disabled={busy} onPick={setFile('selfie')} />
          <DocSlot label="Proof of address" hint="A recent utility bill or bank statement."
            file={files.proof_of_address} disabled={busy} onPick={setFile('proof_of_address')} />
        </Stack>
      </Paper>

      <Paper sx={{ p: 2.5 }}>
        <Stack spacing={2.5}>
          <Typography variant="h3" component="h2">Next of kin</Typography>
          <TextField label="Full name" value={kinName} onChange={(e) => setKinName(e.target.value)} disabled={busy} />
          <TextField label="Phone number" value={kinPhone} onChange={(e) => setKinPhone(e.target.value)}
            inputMode="tel" error={kinPhone !== '' && !PHONE_RE.test(kinPhoneValue)}
            helperText={kinPhone !== '' && !PHONE_RE.test(kinPhoneValue) ? 'Enter 9 to 15 digits, with an optional +.' : ' '}
            disabled={busy} />
        </Stack>
      </Paper>

      {busy && <LinearProgress />}
      {error && <Alert severity="error">{error}</Alert>}

      <Box>
        <Button variant="contained" size="large" disabled={busy || !ready} onClick={() => void submit()}>
          {busy ? 'Submitting…' : 'Submit for review'}
        </Button>
        {!busy && !ready && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }} role="status">
            Still needed: {missing.join(', ')}.
          </Typography>
        )}
      </Box>
    </Stack>
  )
}
