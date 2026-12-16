import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TransferWriteOff from './TransferWriteOff'
import type { HubTransfer } from '../../lib/types'

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('../../lib/supabase', () => ({ supabase: { rpc: (name: string, args?: unknown) => db.rpc(name, args) } }))

const transfer = (over: Partial<HubTransfer> = {}) => ({
  id: 't1', dispatched_grams: 100000, received_grams: 60000, discrepancy_grams: 0,
  dispatched_by: 'dispatcher', received_by: 'receiver',
  discrepancy_proposed_by: null, discrepancy_proposed_grams: 0, discrepancy_proposal_note: null,
  ...over,
}) as unknown as HubTransfer

function setup(t: HubTransfer) {
  const fail = vi.fn()
  const run = vi.fn((_id: string, fn: () => PromiseLike<unknown>) => { void fn() })
  render(<TransferWriteOff t={t} me="admin-b" busy={false} run={run as never} fail={fail} />)
  return { fail, run }
}

describe('transfer write-off', () => {
  beforeEach(() => { db.rpc.mockReset().mockResolvedValue({ error: null }) })

  it('asks for the reason in a dialog, never a browser prompt, and proposes with it', async () => {
    const browserPrompt = vi.spyOn(window, 'prompt')
    setup(transfer())
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Propose write-off' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('button', { name: 'Propose write-off' })).toHaveProperty('disabled', true)
    await user.type(dialog.getByRole('textbox'), '  Truck lost a sack  ')
    await user.click(dialog.getByRole('button', { name: 'Propose write-off' }))
    expect(db.rpc).toHaveBeenCalledWith('propose_hub_transfer_discrepancy', { _transfer_id: 't1', _note: 'Truck lost a sack' })
    expect(browserPrompt).not.toHaveBeenCalled()
  })

  it('does nothing if the person backs out', async () => {
    const { run } = setup(transfer())
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Propose write-off' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Back' }))
    expect(run).not.toHaveBeenCalled()
    expect(db.rpc).not.toHaveBeenCalled()
  })

  it('confirms a proposal with the proposer’s reason filled in, and can be edited', async () => {
    setup(transfer({ discrepancy_proposed_by: 'admin-a', discrepancy_proposed_grams: 40000, discrepancy_proposal_note: 'Spillage' }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Confirm write-off' }))
    const dialog = within(screen.getByRole('dialog'))
    expect(dialog.getByRole('textbox')).toHaveProperty('value', 'Spillage')
    await user.type(dialog.getByRole('textbox'), ' confirmed on site')
    await user.click(dialog.getByRole('button', { name: 'Confirm write-off' }))
    expect(db.rpc).toHaveBeenCalledWith('close_hub_transfer_discrepancy', { _transfer_id: 't1', _note: 'Spillage confirmed on site' })
  })
})
