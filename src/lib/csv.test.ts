import { describe, expect, it } from 'vitest'
import { csvCell, toCsv } from './csv'

describe('csvCell', () => {
  it('leaves plain values alone and blanks nulls', () => {
    expect(csvCell('Maize')).toBe('Maize')
    expect(csvCell(42)).toBe('42')
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
  })

  it.each(['=SUM(A1:A9)', '+1', '-1', '@cmd', '\tx', '\rx'])(
    'defuses the spreadsheet formula %j typed by a user', (value) => {
      expect(csvCell(value).replace(/^"/, '').startsWith("'")).toBe(true)
    },
  )

  it('keeps a genuine negative number as a number', () => {
    expect(csvCell(-5000)).toBe('-5000')
  })

  it('quotes cells holding commas, quotes or line breaks', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('two\nlines')).toBe('"two\nlines"')
  })

  it('applies both protections together', () => {
    expect(csvCell('=HYPERLINK("x","y")')).toBe(`"'=HYPERLINK(""x"",""y"")"`)
  })
})

describe('toCsv', () => {
  it('joins cells with commas and rows with CRLF', () => {
    expect(toCsv([['name', 'kg'], ['Okello', 12.5], ['Nakato', null]])).toBe('name,kg\r\nOkello,12.5\r\nNakato,')
  })
})
