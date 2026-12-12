import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sb = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn() }))
vi.mock('../lib/supabase', () => ({
  supabase: { rpc: sb.rpc, storage: { from: () => ({ upload: sb.upload }) } },
}))

const refreshProfile = vi.fn().mockResolvedValue(undefined)
vi.mock('../auth/AuthProvider', () => ({
  useAuth: () => ({
    session: { user: { id: 'user-1' } }, refreshProfile,
    profile: { id: 'user-1', email: 'a@b.co', phone: null, kyc_status: 'none' },
  }),
}))

const { default: Kyc } = await import('./Kyc')

const submitButton = () => screen.getByRole('button', { name: 'Submit for review' })
const stillNeeded = () => screen.queryByRole('status')?.textContent ?? ''

/** The hidden <input type=file> that belongs to the upload slot with this label. */
function slotInput(label: RegExp) {
  const input = screen.getByText(label).parentElement?.parentElement?.parentElement?.querySelector('input[type=file]')
  if (!input) throw new Error(`no upload slot for ${label}`)
  return input as HTMLInputElement
}
const pdf = (name: string) => new File(['x'], name, { type: 'application/pdf' })

async function fillRepresentative(user: ReturnType<typeof userEvent.setup>, corporate: boolean) {
  await user.type(screen.getByLabelText(corporate ? 'Representative’s full legal name' : 'Full legal name'), 'Aelle Okello')
  fireEvent.change(screen.getByLabelText(corporate ? 'Representative’s date of birth' : 'Date of birth'), { target: { value: '1990-05-10' } })
  await user.type(screen.getByLabelText('Your phone number'), '0772123456')
  await user.type(screen.getByLabelText('Physical address'), 'Plot 4, Mbale')
  await user.type(screen.getByLabelText('NIN'), 'CM12345678ABCD')
  fireEvent.change(slotInput(/^National ID, front/), { target: { files: [pdf('id-front.pdf')] } })
  await user.type(screen.getAllByLabelText('Full name').at(-1)!, 'Next Kin')
  await user.type(screen.getByLabelText('Phone number'), '0711000000')
}

function setup() {
  const user = userEvent.setup()
  render(<MemoryRouter><Kyc /></MemoryRouter>)
  return user
}

beforeEach(() => {
  sb.rpc.mockReset().mockResolvedValue({ data: null, error: null })
  sb.upload.mockReset().mockResolvedValue({ error: null })
  refreshProfile.mockClear()
})

describe('KYC form: telling the applicant what is missing', () => {
  it('starts disabled and lists everything an individual still has to give', () => {
    setup()
    expect(submitButton()).toBeDisabled()
    const text = stillNeeded()
    for (const item of ['Full legal name', 'Date of birth', 'Your phone number', 'Physical address',
      'NIN (14 letters and numbers)', 'National ID, front (upload)', 'Next of kin’s name', 'Next of kin’s phone number']) {
      expect(text).toContain(item)
    }
    expect(text).not.toContain('Organisation')
    expect(text).not.toContain('Certificate')
  })

  it('adds the organisation items, and names the representative, for a company', async () => {
    const user = setup()
    await user.click(screen.getByLabelText('Company or organisation'))

    const text = stillNeeded()
    expect(text).toContain('Representative’s full legal name')
    expect(text).toContain('Representative’s date of birth')
    expect(text).toContain('Organisation name')
    expect(text).toContain('Registration number')
    expect(text).toContain('Certificate of incorporation (upload)')
    expect(screen.getByText(/details in this section are for the person applying on its behalf/)).toBeInTheDocument()
    expect(submitButton()).toBeDisabled()
  })

  it('drops each item from the list as it is completed', async () => {
    const user = setup()
    await user.click(screen.getByLabelText('Company or organisation'))
    expect(stillNeeded()).toContain('Organisation name')

    await user.type(screen.getByLabelText('Organisation name'), 'Gero Smoove Ltd')
    expect(stillNeeded()).not.toContain('Organisation name')
    expect(stillNeeded()).toContain('Registration number')

    fireEvent.change(slotInput(/^Certificate of incorporation/), { target: { files: [pdf('cert.pdf')] } })
    expect(stillNeeded()).not.toContain('Certificate')
  })

  it('refuses a representative under 18 and says why', async () => {
    const user = setup()
    await user.click(screen.getByLabelText('Company or organisation'))
    const young = new Date()
    young.setFullYear(young.getFullYear() - 10)
    fireEvent.change(screen.getByLabelText('Representative’s date of birth'), { target: { value: young.toISOString().slice(0, 10) } })

    expect(screen.getByText('You must be 18 or older to invest.')).toBeInTheDocument()
    expect(stillNeeded()).toContain('A date of birth that makes you 18 or older')
  })

  it('enables the button, and removes the list, once a company application is complete', async () => {
    const user = setup()
    await user.click(screen.getByLabelText('Company or organisation'))
    await fillRepresentative(user, true)
    expect(submitButton()).toBeDisabled() // organisation details still missing

    await user.type(screen.getByLabelText('Organisation name'), 'Gero Smoove Ltd')
    await user.type(screen.getByLabelText('Registration number'), '80020012345678')
    fireEvent.change(slotInput(/^Certificate of incorporation/), { target: { files: [pdf('cert.pdf')] } })

    expect(submitButton()).toBeEnabled()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })
})

describe('KYC form: submitting a company', () => {
  it('uploads the certificate and sends the organisation and representative details', async () => {
    const user = setup()
    await user.click(screen.getByLabelText('Company or organisation'))
    await fillRepresentative(user, true)
    await user.type(screen.getByLabelText('Organisation name'), 'Gero Smoove Ltd')
    await user.type(screen.getByLabelText('Registration number'), '80020012345678')
    fireEvent.change(slotInput(/^Certificate of incorporation/), { target: { files: [pdf('cert.pdf')] } })

    await user.click(submitButton())

    await waitFor(() => expect(sb.rpc).toHaveBeenCalledTimes(1))
    expect(sb.upload).toHaveBeenCalledTimes(2) // ID front + certificate
    const [name, args] = sb.rpc.mock.calls[0]
    expect(name).toBe('submit_kyc')
    expect(args).toMatchObject({
      _applicant_type: 'corporate',
      _full_legal_name: 'Aelle Okello',
      _organisation_name: 'Gero Smoove Ltd',
      _organisation_registration_number: '80020012345678',
      _nin: 'CM12345678ABCD',
      _phone: '256772123456',
      _next_of_kin_phone: '0711000000',
    })
    expect(args._documents.map((d: { type: string }) => d.type).sort())
      .toEqual(['certificate_of_incorporation', 'national_id_front'])
    expect(await screen.findByText(/Your documents are being reviewed/)).toBeInTheDocument()
    expect(refreshProfile).toHaveBeenCalled()
  })

  it('shows the server’s reason when the submission is refused', async () => {
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'You already have a submission waiting for review' } })
    const user = setup()
    await fillRepresentative(user, false)

    await user.click(submitButton())

    expect(await screen.findByText('You already have a submission waiting for review')).toBeInTheDocument()
    expect(screen.queryByText(/Your documents are being reviewed/)).not.toBeInTheDocument()
  })
})
