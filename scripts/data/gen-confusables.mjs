/**
 * Writes `src/protocols/resolution/confusables.json` from Unicode's `confusables.txt` (UTS #39, the "MA" table), the data a provider's
 * mark label is read against (`src/protocols/resolution/confusables.ts`). Not a guard: a developer step, run when Unicode publishes a new
 * version.
 *
 *   node scripts/data/gen-confusables.mjs <path to confusables.txt>          writes the JSON
 *   node scripts/data/gen-confusables.mjs --check <path to confusables.txt>  exits 1 when the JSON in the tree differs
 *
 * The file is fetched by hand from https://www.unicode.org/Public/security/latest/confusables.txt, so a build never
 * reaches the network. Plain Node, no dependencies (Rule 8).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isInvokedDirectly } from '../lib/cli.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const OUTPUT = join(here, '..', '..', 'src', 'protocols', 'resolution', 'confusables.json')

export const NOTICE = join(here, '..', '..', 'src', 'protocols', 'resolution', 'confusables.LICENSE.txt')

const SOURCE = 'https://www.unicode.org/Public/security/latest/confusables.txt'
const LICENCE = 'Unicode License v3, https://www.unicode.org/license.txt'

/**
 * The mappings of `confusables.txt` and the version it carries. A line is `<hex> ; <hex> <hex> ; MA # comment`: one source
 * code point and the one or more code points it is read as. Throws on a line that is not in that shape, so a change of
 * format fails loudly instead of dropping rows.
 */
export function parseConfusables (text, minimumRows = 5000) {
  const version = /^#\s*Version:\s*(\S+)/m.exec(text)?.[1]
  const date = /^#\s*Date:\s*(\d{4}-\d{2}-\d{2})/m.exec(text)?.[1]
  if (version === undefined || date === undefined) throw new Error('confusables.txt: no Version or Date line')
  const rows = []
  for (const raw of text.replace(/^\uFEFF/, '').split('\n')) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const fields = line.split('#')[0].split(';').map((field) => field.trim())
    if (fields.length < 3 || !/^[0-9A-F]{4,6}$/.test(fields[0]) || !/^[0-9A-F]{4,6}( [0-9A-F]{4,6}){0,19}$/.test(fields[1]) || fields[2] !== 'MA') {
      throw new Error(`confusables.txt: unreadable line ${JSON.stringify(raw)}`)
    }
    rows.push([fields[0], fields[1].split(' ')])
  }
  if (rows.length < minimumRows) throw new Error(`confusables.txt: only ${String(rows.length)} rows`)
  rows.sort((a, b) => parseInt(a[0], 16) - parseInt(b[0], 16))
  for (let i = 1; i < rows.length; i++) if (rows[i][0] === rows[i - 1][0]) throw new Error(`confusables.txt: ${rows[i][0]} is mapped twice`)
  return { version, date, rows }
}

/** The JSON text written: the table as one string of `<source>><target>[.<target>...]` words, so the file stays a few lines long. */
export function renderConfusables ({ version, date, rows }) {
  const table = rows.map(([source, targets]) => `${source}>${targets.join('.')}`).join(' ')
  return `${JSON.stringify({ source: SOURCE, version, date, licence: LICENCE, table }, null, 2)}\n`
}

if (isInvokedDirectly(import.meta.url)) {
  const check = process.argv[2] === '--check'
  const input = process.argv[check ? 3 : 2]
  if (input === undefined) {
    console.error('usage: node scripts/data/gen-confusables.mjs [--check] <path to confusables.txt>')
    process.exit(2)
  }
  if (!existsSync(NOTICE)) {
    console.error(`${NOTICE} is missing: Unicode's licence requires its notice with the data`)
    process.exit(1)
  }
  const rendered = renderConfusables(parseConfusables(readFileSync(input, 'utf8')))
  if (check) {
    const same = readFileSync(OUTPUT, 'utf8') === rendered
    console.log(same ? 'src/protocols/resolution/confusables.json matches the file' : 'src/protocols/resolution/confusables.json differs from the file')
    process.exit(same ? 0 : 1)
  }
  writeFileSync(OUTPUT, rendered)
  console.log(`wrote ${OUTPUT}`)
}
