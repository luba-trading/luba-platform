import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import AdvanceRecoveries from './AdvanceRecoveries'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/supabase', () => ({ supabase: { rpc } }))
vi.mock('../../../auth/AuthProvider', () => ({ useAuth: () => ({ session: { user: { id: 'me' } } }) }))

it('sends a recovery for approval', async () => {
  rpc.mockImplementation((name: string) => Promise.resolve({
    data: name === 'list_farmer_obligations'
      ? [{ id: 'a1', kind: 'consignment_advance', status: 'open', farmer_name: 'Akello', hub_name: 'Kampala', outstanding_ugx: 20000 }]
      : [],
    error: null,
  }))
  const user = userEvent.setup()
  render(<AdvanceRecoveries />)
  await user.click(await screen.findByRole('button', { name: 'Record recovery' }))
  await user.type(screen.getByLabelText('Reference'), 'D-1')
  await user.click(screen.getByRole('button', { name: 'Send for approval' }))
  expect(rpc).toHaveBeenCalledWith('request_advance_recovery', { _obligation_id: 'a1', _amount_ugx: 20000, _method: 'delivery', _reference: 'D-1' })
})
