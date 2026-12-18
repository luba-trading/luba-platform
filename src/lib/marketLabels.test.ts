import { describe, expect, it } from 'vitest'
import { marketTradeLabel } from './marketLabels'

describe('marketTradeLabel', () => {
  it('calls money out of the investor’s wallet a purchase and money in a sale', () => {
    expect(marketTradeLabel(-46_460)).toBe('Bought on the marketplace')
    expect(marketTradeLabel(46_000)).toBe('Sold on the marketplace')
  })
})
