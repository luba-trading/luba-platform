export type CsvCell = string | number | null | undefined

/**
 * One CSV cell. A value that starts with = + - @ (or a tab/CR) would run as a formula when
 * the file is opened in a spreadsheet, and names and notes here are typed by users, so
 * those get a leading apostrophe. Plain negative numbers are left as they are.
 */
export function csvCell(value: CsvCell): string {
  if (value === null || value === undefined) return ''
  let text = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const toCsv = (rows: CsvCell[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n')

/** Saves rows as a .csv file. The BOM makes Excel read non-English names correctly. */
export function downloadCsv(filename: string, rows: CsvCell[][]) {
  const blob = new Blob(['\uFEFF', toCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
