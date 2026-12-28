// The `loadRows` member of a protocol and of a data-gathering integration (contracts/integration-protocols.ts carries the meaning): read into exactly the members
// the contract names. The form and the record types a row may name are checked here; which scheme a record type's addresses belong to is the host's to settle when it
// asks, so no list of schemes is restated.
import { INTEGRATION_LIMITS, LOAD_ROW_LIMITS } from '../../contracts/index.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { compact, optionalText, present, requiredText } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, reject } from './manifest.js'
import { listOf, strict } from './name-call-contracts.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads this list against `contracts/integration-protocols.ts`. */
export const LOAD_ROW_KEYS = ['id', 'record', 'place', 'mode', 'source', 'note', 'offer', 'yes', 'networkOnly']

/** The record types a row never loads: the web server rows are the browser's own. */
const SERVER_RECORDS: readonly string[] = ['https', 'http']
const ROW_ID = /^[a-z0-9][a-z0-9-]*$/

function oneOf<T extends string> (raw: Fields, at: string, key: string, allowed: readonly T[]): T | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) reject(`${at}.${key} must be ${allowed.map((each) => `"${each}"`).join(' or ')}, got ${describeValue(value)}`)
  return value as T
}

function readRow (value: unknown, at: string, records: readonly string[] | undefined): Fields {
  const declared = strict(value, at, LOAD_ROW_KEYS)
  const record = requiredText(declared, at, 'record', 32)
  if (recordTypeDefinition(record) === undefined || SERVER_RECORDS.includes(record)) reject(`${at}.record must be a record type this Orivon defines that is not a web server's, got ${describeValue(record)}`)
  if (records !== undefined && !records.includes(record)) reject(`${at}.record must be one of the declaration's records, got ${describeValue(record)}`)
  const id = optionalText(declared, at, 'id', LOAD_ROW_LIMITS.idLength)
  if (id !== undefined && !ROW_ID.test(id)) reject(`${at}.id must be lower-case letters, digits and hyphens, starting with a letter or a digit, got ${describeValue(id)}`)
  const networkOnly = present(declared, 'networkOnly')
  if (networkOnly !== undefined && networkOnly !== true) reject(`${at}.networkOnly must be true when present, got ${describeValue(networkOnly)}`)
  return compact({
    id,
    record,
    place: oneOf(declared, at, 'place', ['early', 'late']),
    mode: oneOf(declared, at, 'mode', ['on', 'ask', 'off']),
    source: optionalText(declared, at, 'source', INTEGRATION_LIMITS.nameLength),
    note: requiredText(declared, at, 'note', LOAD_ROW_LIMITS.noteLength),
    offer: optionalText(declared, at, 'offer', LOAD_ROW_LIMITS.offerLength),
    yes: optionalText(declared, at, 'yes', LOAD_ROW_LIMITS.noteLength),
    networkOnly
  })
}

/**
 * The rows of the entry at `path`, or undefined when it declares none. `records` is the entry's own record types when it is a data-gathering declaration, which its
 * rows must name; a protocol's rows may name any record type but the web server's. An empty list is refused: omit the member instead.
 */
export function readLoadRows (raw: Fields, path: string, records?: readonly string[]): readonly Fields[] | undefined {
  const list = listOf(raw, path, 'loadRows', LOAD_ROW_LIMITS.rows, false)
  if (list === undefined) return undefined
  if (list.length === 0) reject(`${path}.loadRows must not be empty when present -- omit the field instead`)
  const read = list.map((entry, index) => readRow(entry, `${path}.loadRows[${String(index)}]`, records))
  const seen = new Set<string>()
  for (const row of read) {
    const name = `${row['record'] as string}.${(row['id'] as string | undefined) ?? ''}`
    if (seen.has(name)) reject(`${path}.loadRows lists two rows of ${row['record'] as string} that an id does not tell apart`)
    seen.add(name)
  }
  return read
}
