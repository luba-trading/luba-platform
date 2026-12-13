import { describe, expect, it } from 'vitest'
import { writeOffState } from './transferWriteOff'

const base = { dispatched_by: 'hub-mgr', received_by: 'hub-mgr-2', discrepancy_proposed_by: null as string | null }

describe('writeOffState', () => {
  it('lets an admin who handled none of it propose a write-off', () => {
    expect(writeOffState(base, 'admin-a')).toEqual({ proposed: false, blocked: null })
  })

  it('blocks the person who dispatched or received the transfer', () => {
    expect(writeOffState({ ...base, dispatched_by: 'admin-a' }, 'admin-a').blocked).toMatch(/dispatched or received/)
    expect(writeOffState({ ...base, received_by: 'admin-a' }, 'admin-a').blocked).toMatch(/dispatched or received/)
  })

  it('blocks the proposer from confirming their own write-off', () => {
    const s = writeOffState({ ...base, discrepancy_proposed_by: 'admin-a' }, 'admin-a')
    expect(s.proposed).toBe(true)
    expect(s.blocked).toMatch(/different admin/)
  })

  it('lets a different admin confirm a proposed write-off', () => {
    expect(writeOffState({ ...base, discrepancy_proposed_by: 'admin-a' }, 'admin-b')).toEqual({ proposed: true, blocked: null })
  })

  it('never blocks on a missing user id by accident', () => {
    expect(writeOffState({ ...base, dispatched_by: null, received_by: null }, '').blocked).toBeNull()
  })
})
