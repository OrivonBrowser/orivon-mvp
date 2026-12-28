import { describe, expect, it } from 'vitest'
import { declarationHashOf } from '../../loader/manifest/integrations.js'
import type { Integration } from '../../contracts/index.js'
import {
  EMPTY_REVOCATIONS, MAX_ISSUED_AHEAD_MS, MAX_REASON_LENGTH, MAX_REVOCATION_BYTES, MAX_REVOCATION_ENTRIES, MAX_VALUE_LENGTH, REVOCATION_FORMAT,
  indexRevocations, newestRevocations, parseRevocations, serializeRevocations, subjectOfDeclaration, subjectOfEntry
} from '../revocations.js'
import type { RevocationEntry, RevocationList } from '../revocations.js'
import { addExtension } from '../registry-edit.js'
import { ORIGIN, accepted, installed, seeded } from './fixtures.js'

const NOW = Date.parse('2026-10-28T12:00:00Z')
const HASH = 'ab'.repeat(32)
const listOf = (entries: unknown[], issued = '2026-10-01T00:00:00Z'): unknown => ({ format: REVOCATION_FORMAT, issued, entries })
const entry = (kind: string, value: string, reason = 'It sent keys away.'): unknown => ({ kind, value, reason })
const parsed = (raw: unknown): RevocationList => {
  const result = parseRevocations(raw, NOW)
  if (!result.ok) throw new Error(result.reason)
  return result.list
}

describe('parsing a revocation list', () => {
  it('reads the three kinds of entry and the date', () => {
    const list = parsed(listOf([entry('hash', HASH), entry('origin', 'https://bad.eth'), entry('code', 'PAY_0_1@bad.eth')]))
    expect(list.issued).toBe(Date.parse('2026-10-01T00:00:00Z'))
    expect(list.entries.map((each) => each.kind)).toEqual(['hash', 'origin', 'code'])
    expect(list.entries[0]).toEqual({ kind: 'hash', value: HASH, reason: 'It sent keys away.' })
  })

  it('reads an empty list', () => {
    expect(parsed(listOf([])).entries).toEqual([])
  })

  it.each([
    ['not an object', 'text'],
    ['an array', []],
    ['another format', { format: 'orivon-revocations/2', issued: '2026-10-01T00:00:00Z', entries: [] }],
    ['no format', { issued: '2026-10-01T00:00:00Z', entries: [] }],
    ['no date', { format: REVOCATION_FORMAT, entries: [] }],
    ['a date with no zone', listOf([], '2026-10-01T00:00:00')],
    ['a date that does not exist', listOf([], '2026-13-45T00:00:00Z')],
    ['a number for a date', { format: REVOCATION_FORMAT, issued: 5, entries: [] }],
    ['no entries', { format: REVOCATION_FORMAT, issued: '2026-10-01T00:00:00Z' }],
    ['entries that are not a list', { format: REVOCATION_FORMAT, issued: '2026-10-01T00:00:00Z', entries: {} }]
  ])('refuses %s', (_, raw) => {
    expect(parseRevocations(raw, NOW).ok).toBe(false)
  })

  it('refuses a list dated more than a day ahead, and takes one dated within it', () => {
    const ahead = new Date(NOW + MAX_ISSUED_AHEAD_MS + 1000).toISOString()
    const near = new Date(NOW + MAX_ISSUED_AHEAD_MS - 1000).toISOString()
    expect(parseRevocations(listOf([], ahead), NOW)).toEqual({ ok: false, reason: 'it is dated in the future' })
    expect(parseRevocations(listOf([], near), NOW).ok).toBe(true)
  })

  it('takes the most entries and refuses one more', () => {
    const many = (count: number): unknown[] => Array.from({ length: count }, (_, index) => entry('hash', index.toString(16).padStart(64, '0')))
    const full = parseRevocations(listOf(many(MAX_REVOCATION_ENTRIES)), NOW)
    expect(full.ok && full.list.entries.length).toBe(MAX_REVOCATION_ENTRIES)
    expect(parseRevocations(listOf(many(MAX_REVOCATION_ENTRIES + 1)), NOW).ok).toBe(false)
  })

  it('keeps a list of the most entries, each at its longest, under the size the fetch allows', () => {
    const longest: RevocationEntry = { kind: 'origin', value: `https://${'a'.repeat(MAX_VALUE_LENGTH - 'https://'.length - 4)}.eth`, reason: 'r'.repeat(MAX_REASON_LENGTH) }
    const list: RevocationList = { issued: NOW, entries: Array.from({ length: MAX_REVOCATION_ENTRIES }, () => longest) }
    expect(serializeRevocations(list).length).toBeLessThan(MAX_REVOCATION_BYTES)
  })

  it('leaves out an entry that does not hold and counts it, keeping the others', () => {
    const result = parseRevocations(listOf([
      entry('hash', HASH),
      entry('hash', 'AB'.repeat(32)),
      entry('hash', 'ab'.repeat(31)),
      entry('origin', 'https://bad.eth/path'),
      entry('origin', 'ftp://bad.eth'),
      entry('code', 'not a code'),
      entry('code', 'ETH_NET_0_1'),
      entry('kind', 'x'),
      entry('hash', HASH, ''),
      entry('hash', HASH, 'r'.repeat(MAX_REASON_LENGTH + 1)),
      entry('origin', 'https://good.eth', 'two\nlines'),
      { kind: 'hash', value: HASH },
      'text',
      null,
      entry('origin', 'https://other.eth')
    ]), NOW)
    expect(result.ok && result.list.entries.map((each) => each.value)).toEqual([HASH, 'https://other.eth'])
    expect(result.ok && result.dropped).toBe(13)
  })

  it('keeps the first of an entry listed twice and trims a reason', () => {
    const list = parsed(listOf([entry('hash', HASH, '  First.  '), entry('hash', HASH, 'Second.')]))
    expect(list.entries).toEqual([{ kind: 'hash', value: HASH, reason: 'First.' }])
  })

  it('ignores members it does not know', () => {
    const list = parsed({ ...(listOf([{ kind: 'hash', value: HASH, reason: 'Bad.', extra: 1 }]) as object), note: 'x' })
    expect(list.entries).toEqual([{ kind: 'hash', value: HASH, reason: 'Bad.' }])
  })

  it('reads back what it wrote', () => {
    const list = parsed(listOf([entry('hash', HASH), entry('origin', 'https://bad.eth')]))
    expect(parsed(JSON.parse(serializeRevocations(list)))).toEqual(list)
  })
})

describe('the newer list wins', () => {
  const at = (issued: number): RevocationList => ({ issued, entries: [{ kind: 'hash', value: HASH, reason: String(issued) }] })

  it('takes the list issued last, whatever the order', () => {
    expect(newestRevocations(at(1), at(3), at(2)).issued).toBe(3)
    expect(newestRevocations(at(3), at(1)).issued).toBe(3)
  })

  it('takes the earlier argument when two share a date, and ignores what is missing', () => {
    const first = at(5)
    expect(newestRevocations(undefined, first, { ...first, entries: [] })).toBe(first)
  })

  it('is the empty list when there is none', () => {
    expect(newestRevocations()).toBe(EMPTY_REVOCATIONS)
    expect(newestRevocations(undefined)).toBe(EMPTY_REVOCATIONS)
  })
})

describe('asking a list about a subject', () => {
  const index = indexRevocations(parsed(listOf([
    entry('hash', HASH, 'The module sent keys away.'),
    entry('origin', 'https://bad.eth', 'The site is a fake.'),
    entry('code', 'PAY_0_1@bad.eth', 'The code hides a transfer.')
  ])))

  it('names the reason of a hash, an origin or a code', () => {
    expect(index.reasonFor({ hashes: [HASH], codes: [] })).toBe('The module sent keys away.')
    expect(index.reasonFor({ origin: 'https://bad.eth', hashes: [], codes: [] })).toBe('The site is a fake.')
    expect(index.reasonFor({ hashes: [], codes: ['PAY_0_1@bad.eth'] })).toBe('The code hides a transfer.')
  })

  it('names nothing for a subject the list does not hold', () => {
    expect(index.reasonFor({ origin: 'https://good.eth', hashes: ['cd'.repeat(32)], codes: ['PAY_0_1@good.eth'] })).toBeUndefined()
    expect(index.reasonFor({ hashes: [], codes: [] })).toBeUndefined()
  })

  it('matches an origin exactly, not a subdomain or a sibling', () => {
    expect(index.reasonFor({ origin: 'https://sub.bad.eth', hashes: [], codes: [] })).toBeUndefined()
    expect(index.reasonFor({ origin: 'http://bad.eth', hashes: [], codes: [] })).toBeUndefined()
  })
})

describe('the subject of a declaration', () => {
  const standard: Integration = { type: 'standard', id: 'std', name: 'Std', code: 'PAY_0_1@site.example', module: 'std.json', hash: HASH }
  const search: Integration = { type: 'search', id: 'search', name: 'Search', url: 'https://s.example/?q=%s' }

  it('holds the hash of the declaration, the module it names, its site and the code a standard defines', () => {
    expect(subjectOfDeclaration(standard, ORIGIN, 'dd'.repeat(32))).toEqual({ origin: ORIGIN, hashes: ['dd'.repeat(32), HASH], codes: ['PAY_0_1@site.example'] })
    expect(subjectOfDeclaration(search, ORIGIN, declarationHashOf(search))).toEqual({ origin: ORIGIN, hashes: [declarationHashOf(search)], codes: [] })
  })

  it('is read from an installed row and never from a built-in', () => {
    const rows = seeded(installed(search, 'search'), { builtIn: true, id: 'builtin:x', type: 'dashboard', key: 'dashboard', name: 'X', installedAt: 1 })
    expect(subjectOfEntry(rows[0] ?? ({} as never))?.origin).toBe(ORIGIN)
    expect(subjectOfEntry(rows[1] ?? ({} as never))).toBeUndefined()
  })
})

describe('the subject of an extension a site carries', () => {
  const ID = 'abcdefghijklmnopabcdefghijklmnop'
  const row = (carrier?: { readonly origin: string, readonly hash: string }) => accepted(addExtension([], { id: ID, name: 'Blocker', uses: [], installedAt: 1, ...(carrier === undefined ? {} : { carrier }) }))[0]

  it('is the site and the file hash the copy was added with, so a list that names either reaches the installed copy', () => {
    const carried = row({ origin: ORIGIN, hash: HASH })
    expect(carried === undefined ? undefined : subjectOfEntry(carried)).toEqual({ origin: ORIGIN, hashes: [HASH], codes: [] })
    const index = indexRevocations({ issued: 1, entries: [{ kind: 'hash', value: HASH, reason: 'It leaks.' }] })
    expect(carried === undefined ? undefined : index.reasonFor(subjectOfEntry(carried) ?? { hashes: [], codes: [] })).toBe('It leaks.')
  })

  it('is none for an extension nobody carries', () => {
    const plain = row()
    expect(plain === undefined ? 'no row' : subjectOfEntry(plain)).toBeUndefined()
  })
})
