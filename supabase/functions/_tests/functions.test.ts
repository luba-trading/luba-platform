// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  rpc: vi.fn(), getUser: vi.fn(), createUser: vi.fn(), role: vi.fn(), sms: vi.fn(),
}))

vi.mock('npm:@supabase/supabase-js@2', () => ({
  createClient: () => ({
    rpc: fake.rpc,
    auth: { getUser: fake.getUser, admin: { createUser: fake.createUser } },
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: fake.role }) }) }) }),
  }),
}))
vi.mock('../_shared/providers.ts', () => ({ configuredChannels: () => ['sms'], sendSms: fake.sms, sendEmail: vi.fn() }))
vi.mock('../_shared/templates.ts', () => ({ render: () => ({ subject: 's', body: 'b' }) }))

/** Imports a function with a stand-in Deno and returns the handler it registers. */
async function load(name: string) {
  let handler!: (req: Request) => Promise<Response>
  vi.stubGlobal('Deno', { env: { get: (k: string) => k }, serve: (h: typeof handler) => { handler = h } })
  vi.resetModules()
  await import(`../${name}/index.ts`)
  return handler
}
const post = (token?: string, body?: unknown) =>
  new Request('http://fn', {
    method: 'POST', body: JSON.stringify(body ?? {}),
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
const SERVICE = 'SUPABASE_SERVICE_ROLE_KEY'
const calls = () => fake.rpc.mock.calls.map((c) => c[0])

beforeEach(() => { Object.values(fake).forEach((f) => f.mockReset()) })

describe.each(['check-price-windows', 'dispatch-notifications'])('%s', (name) => {
  it('refuses callers without the service role key', async () => {
    const fn = await load(name)
    expect((await fn(post('anon'))).status).toBe(403)
    expect((await fn(post())).status).toBe(403)
    expect(fake.rpc).not.toHaveBeenCalled()
  })
  it('reports a database error', async () => {
    fake.rpc.mockResolvedValue({ data: null, error: { message: 'down' } })
    expect((await (await load(name))(post(SERVICE))).status).toBe(500)
  })
})

describe('dispatch-notifications sending', () => {
  it('records each success and failure separately', async () => {
    const row = (id: string) => ({ id, channel: 'sms', to_address: '077', template: 't', payload: {} })
    fake.rpc.mockImplementation(async (n: string) => ({ data: n === 'claim_notifications' ? [row('a'), row('b')] : null, error: null }))
    fake.sms.mockResolvedValueOnce('ref-a').mockRejectedValueOnce(new Error('no credit'))
    const res = await (await load('dispatch-notifications'))(post(SERVICE))
    expect(await res.json()).toMatchObject({ claimed: 2, sent: 1, failed: 1 })
    expect(fake.rpc).toHaveBeenCalledWith('mark_notification_sent', { _id: 'a', _provider_reference: 'ref-a' })
    expect(fake.rpc).toHaveBeenCalledWith('mark_notification_failed', { _id: 'b', _error: 'no credit' })
  })
})

describe('provision-staff-account', () => {
  const good = { invite_id: 'i1', password: 'long-enough' }
  beforeEach(() => {
    fake.getUser.mockResolvedValue({ data: { user: { id: 'admin1' } }, error: null })
    fake.role.mockResolvedValue({ data: { role: 'platform_admin' }, error: null })
    fake.rpc.mockResolvedValue({ data: { id: 'i1', email: 'a@b.co', role: 'hub' }, error: null })
    fake.createUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null })
  })
  const run = async (req: Request) => (await load('provision-staff-account'))(req)

  it('refuses a missing sign-in and non-admins', async () => {
    expect((await run(post(undefined, good))).status).toBe(401)
    fake.role.mockResolvedValue({ data: null, error: null })
    expect((await run(post('jwt', good))).status).toBe(403)
    expect(fake.rpc).not.toHaveBeenCalled()
  })
  it('rejects a short password before approving anything', async () => {
    expect((await run(post('jwt', { ...good, password: 'short' }))).status).toBe(400)
    expect(fake.rpc).not.toHaveBeenCalled()
  })
  it('creates no account when the database refuses the approval', async () => {
    fake.rpc.mockResolvedValue({ data: null, error: { message: 'You cannot approve your own invite' } })
    expect((await run(post('jwt', good))).status).toBe(400)
    expect(fake.createUser).not.toHaveBeenCalled()
  })
  it('approves as the signed-in admin, then creates and activates', async () => {
    expect((await run(post('jwt', good))).status).toBe(200)
    expect(fake.rpc).toHaveBeenCalledWith('_approve_staff_invite_for_provision', { _invite_id: 'i1', _approver_id: 'admin1' })
    expect(calls()).toContain('_activate_staff_invite')
  })
  it('marks the invite failed when the account cannot be created', async () => {
    fake.createUser.mockResolvedValue({ data: null, error: { message: 'exists' } })
    expect((await run(post('jwt', good))).status).toBe(400)
    expect(fake.rpc).toHaveBeenCalledWith('_fail_staff_invite', { _invite_id: 'i1', _message: 'exists' })
  })
})
