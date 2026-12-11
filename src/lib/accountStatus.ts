import type { AccountRestriction } from './types'

export const restrictionLabel: Record<AccountRestriction, string> = {
  buying: 'Buying',
  selling: 'Selling',
  withdrawals: 'Withdrawals',
  collections: 'Collections',
}

/** What the investor is told is limited, in plain words. */
export const restrictionPhrase: Record<AccountRestriction, string> = {
  buying: 'buying',
  selling: 'selling',
  withdrawals: 'withdrawing money',
  collections: 'collecting produce',
}
