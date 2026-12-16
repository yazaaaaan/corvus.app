// CSV serialization with spreadsheet formula-injection protection: any cell
// starting with = + - @ tab or CR is prefixed with ' so Excel/Sheets treat it
// as text. Tags: FR-016 SEC-INPUT (CWE-1236)
const DANGEROUS = /^[=+\-@\t\r]/

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (DANGEROUS.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}
