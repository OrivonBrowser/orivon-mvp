// Passwords as CSV, the format other browsers and password managers export and import: RFC 4180 with a header
// row. A file is data from outside, so it is bounded, read without any interpretation of its cells, and every
// address is reduced to an `http(s)` origin before anything is kept. Pure.
import { originFromUrl } from '../../broker/policy/origin.js'
import { isStorableOrigin, MAX_PASSWORD, MAX_USERNAME } from './passwords-file.js'

export const MAX_CSV_ROWS = 5000
export const MAX_CSV_BYTES = 5 * 1024 * 1024

export interface CsvLogin {
  readonly origin: string
  readonly username: string
  readonly password: string
}

export type ParsedCsv =
  | { readonly ok: true, readonly logins: readonly CsvLogin[], readonly skipped: number }
  | { readonly ok: false, readonly reason: 'too-large' | 'not-passwords' }

const URL_COLUMNS = ['url', 'login_uri', 'origin', 'website', 'site', 'address']
const USERNAME_COLUMNS = ['username', 'login_username', 'login', 'user', 'user name', 'email']
const PASSWORD_COLUMNS = ['password', 'login_password']

/** Splits RFC 4180 text into rows of cells: quoted cells keep commas, line breaks and doubled quotes. */
export function parseCsvRows (text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  let cellStarted = false
  const endCell = (): void => { row.push(cell); cell = ''; cellStarted = false }
  const endRow = (): void => {
    endCell()
    // A line with nothing on it is not a row.
    if (row.length > 1 || row[0] !== '') rows.push(row)
    row = []
  }
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  for (let index = 0; index < source.length; index += 1) {
    const char = source.charAt(index)
    if (quoted) {
      if (char !== '"') cell += char
      else if (source.charAt(index + 1) === '"') { cell += '"'; index += 1 } else quoted = false
    } else if (char === '"' && !cellStarted) {
      quoted = true
      cellStarted = true
    } else if (char === ',') {
      endCell()
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source.charAt(index + 1) === '\n') index += 1
      endRow()
    } else {
      cell += char
      cellStarted = true
    }
  }
  if (cell !== '' || cellStarted || row.length > 0) endRow()
  return rows
}

/** A spreadsheet reads a cell that starts with one of these as a formula. */
const FORMULA_START = /^'*[=+\-@\t\r]/

/** A spreadsheet may split a cell at `;`, a tab or `|` and read what follows as a cell of its own. Only a formula that can
 * call or refer to something (`(` or `!`) counts there: passwords hold these separators and signs, and other programs
 * read the export as it is written. */
const INNER_FORMULA = /([;\t\r\n|])(?='*[=+\-@])/g
const INNER_QUOTED = /([;\t\r\n|])'(?='*[=+\-@])/g

/** Replaces each match that has a `(` or a `!` somewhere after it, in one pass whatever the cell's length. */
function beforeCalls (cell: string, pattern: RegExp, added: string): string {
  const last = Math.max(cell.lastIndexOf('('), cell.lastIndexOf('!'))
  return cell.replace(pattern, (found: string, separator: string, at: number) => at < last ? `${separator}${added}` : found)
}

/**
 * A page chooses the username it gets saved under, so an export opened in a spreadsheet must not run it: a cell that
 * would start a formula gets one leading quote, which the spreadsheet shows as text. A cell that already starts with
 * quotes before such a character gets one more, so reading the file back removes exactly what was added.
 */
export function escapeFormulaCell (cell: string): string {
  const inner = beforeCalls(cell, INNER_FORMULA, "'")
  return FORMULA_START.test(cell) ? `'${inner}` : inner
}

/** Undoes `escapeFormulaCell`. */
export function unescapeFormulaCell (cell: string): string {
  const outer = cell.startsWith("'") && FORMULA_START.test(cell.slice(1)) ? cell.slice(1) : cell
  return beforeCalls(outer, INNER_QUOTED, '')
}

const columnOf = (header: readonly string[], names: readonly string[]): number => header.findIndex((cell) => names.includes(cell.trim().toLowerCase()))

/** The origin a cell's address belongs to, or null when it is not an `http(s)` address. */
export function originOfCell (cell: string): string | null {
  const origin = originFromUrl(cell.trim())
  // No site's name holds a comma: such a host is two addresses run together.
  return origin !== null && isStorableOrigin(origin) && !new URL(origin).hostname.includes(',') ? origin : null
}

/** The sites of an address cell. Bitwarden's `login_uri` holds a login's addresses in one cell, joined by commas or line
 * breaks; a part that is no web address is passed over. */
function originsOfCell (cell: string, joined: boolean): string[] {
  const parts = joined ? cell.split(/[,\r\n]+/) : [cell]
  return [...new Set(parts.map(originOfCell).filter((origin): origin is string => origin !== null))]
}

/** Reads an export with a header naming an address, a username and a password column, in any order. A row that cannot be kept is counted as skipped. */
export function parsePasswordsCsv (text: string): ParsedCsv {
  if (text.length > MAX_CSV_BYTES) return { ok: false, reason: 'too-large' }
  const rows = parseCsvRows(text)
  const header = rows[0] ?? []
  const url = columnOf(header, URL_COLUMNS)
  const password = columnOf(header, PASSWORD_COLUMNS)
  const username = columnOf(header, USERNAME_COLUMNS)
  if (url < 0 || password < 0) return { ok: false, reason: 'not-passwords' }

  const joined = header[url]?.trim().toLowerCase() === 'login_uri'

  const logins: CsvLogin[] = []
  let skipped = 0
  for (const [offset, row] of rows.slice(1).entries()) {
    if (offset >= MAX_CSV_ROWS) { skipped += 1; continue }
    const origins = originsOfCell(row[url] ?? '', joined)
    const secret = unescapeFormulaCell(row[password] ?? '')
    const name = username < 0 ? '' : unescapeFormulaCell(row[username] ?? '')
    if (origins.length === 0 || secret === '' || secret.length > MAX_PASSWORD || name.length > MAX_USERNAME) { skipped += 1; continue }
    for (const origin of origins) logins.push({ origin, username: name, password: secret })
  }
  return { ok: true, logins, skipped }
}

function quoteCell (cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell
}

/** The export: `name,url,username,password,note`, the shape the other browsers read back. */
export function printPasswordsCsv (logins: readonly CsvLogin[]): string {
  const lines = ['name,url,username,password,note']
  for (const login of logins) lines.push([new URL(login.origin).hostname, login.origin, escapeFormulaCell(login.username), escapeFormulaCell(login.password), ''].map(quoteCell).join(','))
  return `${lines.join('\r\n')}\r\n`
}
