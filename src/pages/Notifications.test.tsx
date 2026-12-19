import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Notifications from './Notifications'

const db = vi.hoisted(() => ({ rows: [] as unknown[], loadError: null as null | { message: string }, act: vi.fn() }))
vi.mock('../lib/supabase', () => ({
  supabase: {
    from: () => ({ select: () => Promise.resolve({ data: db.rows, error: db.loadError }) }),
    rpc: (name: string, args: unknown) => db.act(name, args),
  },
}))

beforeEach(() => {
  db.rows = []
  db.loadError = null
  db.act.mockReset().mockResolvedValue({ data: null, error: null })
})

const sms = () => screen.getByRole('switch', { name: /Text message/ })
const email = () => screen.getByRole('switch', { name: /Email/ })

describe('Notifications', () => {
  it('has both price alerts on when nothing has been turned off', async () => {
    render(<Notifications />)
    await waitFor(() => expect(sms()).toBeEnabled())
    expect(sms()).toBeChecked()
    expect(email()).toBeChecked()
  })

  it('shows what has been turned off', async () => {
    db.rows = [{ category: 'price_alerts', channel: 'sms' }]
    render(<Notifications />)
    await waitFor(() => expect(sms()).not.toBeChecked())
    expect(email()).toBeChecked()
  })

  it('saves straight away when a switch is turned off, then shows what was saved', async () => {
    render(<Notifications />)
    const user = userEvent.setup()
    await waitFor(() => expect(sms()).toBeEnabled())
    db.rows = [{ category: 'price_alerts', channel: 'sms' }]
    await user.click(sms())
    expect(db.act).toHaveBeenCalledWith('set_notification_opt_out',
      { _category: 'price_alerts', _channel: 'sms', _opted_out: true })
    await waitFor(() => expect(sms()).not.toBeChecked())
  })

  it('turns an alert back on', async () => {
    db.rows = [{ category: 'price_alerts', channel: 'email' }]
    render(<Notifications />)
    const user = userEvent.setup()
    await waitFor(() => expect(email()).toBeEnabled())
    db.rows = []
    await user.click(email())
    expect(db.act).toHaveBeenCalledWith('set_notification_opt_out',
      { _category: 'price_alerts', _channel: 'email', _opted_out: false })
    await waitFor(() => expect(email()).toBeChecked())
  })

  it('shows a refusal and leaves the switch where it was saved', async () => {
    db.act.mockResolvedValue({ data: null, error: { message: 'Not signed in' } })
    render(<Notifications />)
    const user = userEvent.setup()
    await waitFor(() => expect(sms()).toBeEnabled())
    await user.click(sms())
    expect(await screen.findByText('Not signed in')).toBeInTheDocument()
    await waitFor(() => expect(sms()).toBeChecked())
  })

  it('shows a load failure', async () => {
    db.loadError = { message: 'permission denied' }
    render(<Notifications />)
    expect(await screen.findByText('permission denied')).toBeInTheDocument()
  })

  it('says the messages about money and the account cannot be switched off', async () => {
    render(<Notifications />)
    expect(await screen.findByText(/Those can’t be switched off/)).toBeInTheDocument()
  })
})
