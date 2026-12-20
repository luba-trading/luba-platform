import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RoleRequests from './RoleRequests'

const db = vi.hoisted(() => ({ invoke: vi.fn(), invites: [] as unknown[] }))
vi.mock('../../lib/supabase', () => {
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'order']) chain[m] = () => chain
  chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res)
  return {
    supabase: {
      from: () => chain,
      rpc: (name: string) => Promise.resolve({ data: name === 'list_staff_invites' ? db.invites : [], error: null }),
      functions: { invoke: db.invoke },
    },
  }
})

const invite = {
  id: 'inv-1', email: 'new.hub@luba.example', full_name: 'Nora Hub', role: 'hub_manager', hub_id: 'h1',
  hub_name: 'Kabale', reason: 'Covers the new hub', status: 'pending', requested_by: 'a1', requested_by_name: 'Grace Admin',
  requested_at: '2026-12-18T08:00:00Z', approved_by: null, approved_by_name: null, approved_at: null, decided_by: null,
  decided_by_name: null, decided_at: null, decision_note: null, auth_user_id: null, expires_at: '2026-12-25T08:00:00Z',
  error_message: null, can_approve: true,
}

beforeEach(() => {
  db.invites = [invite]
  db.invoke.mockReset().mockResolvedValue({ data: { ok: true }, error: null })
})

async function openApproval() {
  render(<RoleRequests />)
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await user.click(await screen.findByRole('button', { name: /Approve & create account/ }))
  return { user, dialog: within(screen.getByRole('dialog')) }
}

describe('approving a staff invite', () => {
  it('asks the approver for no password, and says so', async () => {
    const { dialog } = await openApproval()
    expect(dialog.getByText(/You do not choose or see a password/)).toBeInTheDocument()
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'Approve & create account' })).toBeEnabled()
  })

  it('sends the invite id and nothing else', async () => {
    const { user, dialog } = await openApproval()
    await user.click(dialog.getByRole('button', { name: 'Approve & create account' }))
    expect(db.invoke).toHaveBeenCalledWith('provision-staff-account', { body: { invite_id: 'inv-1' } })
  })

  it('tells the approver how the new staff member signs in', async () => {
    const { user, dialog } = await openApproval()
    await user.click(dialog.getByRole('button', { name: 'Approve & create account' }))
    expect(await dialog.findByText(/a code is sent to them, and no password is needed/)).toBeInTheDocument()
  })

  it('shows the reason when the account could not be created', async () => {
    db.invoke.mockResolvedValue({ data: { error: 'You cannot approve your own invite' }, error: null })
    const { user, dialog } = await openApproval()
    await user.click(dialog.getByRole('button', { name: 'Approve & create account' }))
    expect(await dialog.findByText('You cannot approve your own invite')).toBeInTheDocument()
  })

  it('no longer tells admins to choose an initial password anywhere on the screen', async () => {
    render(<RoleRequests />)
    await screen.findByText(/Staff invites/)
    expect(screen.queryByText(/initial password/i)).not.toBeInTheDocument()
  })
})
