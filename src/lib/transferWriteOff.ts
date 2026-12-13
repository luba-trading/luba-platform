import type { HubTransfer } from './types'

/**
 * Where a transfer's write-off stands, and whether this admin can take the next step.
 * The database enforces the same rules (`propose_hub_transfer_discrepancy`,
 * `close_hub_transfer_discrepancy`); this only keeps the screen from offering a button
 * that is certain to be refused.
 */
export interface WriteOffState {
  /** An admin has proposed the write-off and it is waiting for a different admin. */
  proposed: boolean
  /** Why this admin cannot propose or confirm it, or null when they can. */
  blocked: string | null
}

export function writeOffState(
  t: Pick<HubTransfer, 'dispatched_by' | 'received_by' | 'discrepancy_proposed_by'>,
  me: string,
): WriteOffState {
  const proposed = t.discrepancy_proposed_by != null
  if (me !== '' && (me === t.dispatched_by || me === t.received_by)) {
    return { proposed, blocked: 'You dispatched or received this transfer, so you cannot write it off.' }
  }
  if (proposed && me !== '' && t.discrepancy_proposed_by === me) {
    return { proposed, blocked: 'You proposed this write-off. A different admin must confirm it.' }
  }
  return { proposed, blocked: null }
}
