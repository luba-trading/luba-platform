import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import HubClosure from './HubClosure'

const db = vi.hoisted(() => ({ blockers: [] as unknown[], requests: [] as unknown[], rpc: vi.fn(), fail: false }))
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: (name: string, args: unknown) => {
  if (name === 'hub_deactivation_blockers') return Promise.resolve({ data: db.blockers, error: db.fail ? { message: 'Cannot check' } : null })
  if (name === 'list_hub_deactivation_requests') return Promise.resolve({ data: db.requests, error: null })
  return db.rpc(name, args)
} } }))
const hub = { id: 'h1', name: 'Jinja', is_active: true }
const show = () => render(<HubClosure hub={hub} onChanged={vi.fn()} />)
beforeEach(() => { db.blockers = []; db.requests = []; db.fail = false; db.rpc.mockReset().mockResolvedValue({ error: null }) })
describe('hub closure workflow', () => {
  it('requires a reason, shows blockers, and requests rather than deactivates', async () => {
    db.blockers = [{ blocker: 'Open transfers', count: 2 }]; show(); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Manage closure for Jinja' }))
    const d = within(screen.getByRole('dialog'))
    expect(await d.findByText(/Open transfers: 2/)).toBeInTheDocument()
    expect(d.getByRole('button', { name: 'Request closure' })).toBeDisabled()
    await user.type(d.getByLabelText('Reason for closure'), 'Closing site')
    await user.click(d.getByRole('button', { name: 'Request closure' }))
    expect(db.rpc).toHaveBeenCalledWith('request_hub_deactivation', { _hub_id: 'h1', _reason: 'Closing site' })
  })
  it('does not allow the requester to approve their own request', async () => {
    db.requests = [{ id: 'r1', reason: 'Closing', requester: 'Sam', can_review: false, can_cancel: true }]
    show(); await userEvent.click(screen.getByRole('button', { name: 'Manage closure for Jinja' }))
    expect(await screen.findByText(/waiting for another admin/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve and deactivate' })).not.toBeInTheDocument()
  })
  it('disables approval while blockers remain and allows another admin after they are resolved', async () => {
    db.requests = [{ id: 'r1', reason: 'Closing', requester: 'Sam', can_review: true, can_cancel: false }]
    db.blockers = [{ blocker: 'Open transfers', count: 1 }]; show(); const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Manage closure for Jinja' }))
    expect(await screen.findByRole('button', { name: 'Approve and deactivate' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    db.blockers = []
    await user.click(await screen.findByRole('button', { name: 'Manage closure for Jinja' }))
    const approve = await screen.findByRole('button', { name: 'Approve and deactivate' })
    expect(approve).toBeEnabled(); await user.click(approve)
    expect(db.rpc).toHaveBeenCalledWith('review_hub_deactivation', { _request_id: 'r1', _approve: true, _note: null })
  })
  it('fails closed if the server cannot check blockers', async () => {
    db.fail = true; show(); await userEvent.click(screen.getByRole('button', { name: 'Manage closure for Jinja' }))
    expect(await screen.findByText('Cannot check')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Request closure' })).not.toBeInTheDocument()
  })
})
