// The allow-list file: every refusal of the format, one spelling for every key, and the copy the profile keeps.
import { describe, expect, it } from 'vitest'
import { BARE_ALLOW_LIST_IPNS_NAME, MAX_ALLOW_LIST_BYTES, MAX_ALLOW_LIST_KEYS, bareAllowListUrl, parseBareAllowList, parseStoredAllowList, readAllowListText, serializeStoredAllowList } from '../allow-list-format.js'
import { keyOf, listOf, peerIdOf } from './allow-list.test-helpers.js'

const NOW = Date.parse('2026-12-21T12:00:00Z')

function refusal (body: unknown, now = NOW): string {
  const parsed = parseBareAllowList(body, now)
  if (parsed.ok) throw new Error('the list was accepted')
  return parsed.reason
}

describe('parseBareAllowList', () => {
  it('accepts a list and gives each key in the one spelling an origin\'s label has', () => {
    const parsed = parseBareAllowList(listOf([keyOf('a'), peerIdOf('b')]), NOW)
    expect(parsed).toEqual({ ok: true, list: { issued: Date.parse('2026-12-20'), keys: [keyOf('a'), keyOf('b')] } })
  })

  it('accepts a list of no keys, a date with a time and a zone, and a date a clock\'s day ahead', () => {
    expect(parseBareAllowList(listOf([]), NOW)).toMatchObject({ ok: true, list: { keys: [] } })
    expect(parseBareAllowList(listOf([], { issued: '2026-12-21T08:30:00+01:00' }), NOW)).toMatchObject({ ok: true })
    expect(parseBareAllowList(listOf([], { issued: '2026-12-22T11:59:59Z' }), NOW)).toMatchObject({ ok: true })
  })

  it('accepts exactly as many keys as are allowed, and refuses one more', () => {
    const keys = Array.from({ length: MAX_ALLOW_LIST_KEYS + 1 }, (_, index) => keyOf(`key ${String(index)}`))
    expect(parseBareAllowList(listOf(keys.slice(0, MAX_ALLOW_LIST_KEYS)), NOW)).toMatchObject({ ok: true })
    expect(refusal(listOf(keys))).toMatch(/more than 500 keys/)
  })

  it.each([null, 'text', 7, [], [listOf([])]])('refuses a body that is not an object: %j', (body) => {
    expect(refusal(body)).toBe('it is not an object')
  })

  it.each([undefined, 'orivon-bare-allowlist/2', 'orivon-pear-allowlist/1', 1])('refuses the format %j', (format) => {
    expect(refusal({ ...listOf([]), format })).toMatch(/its format is not orivon-bare-allowlist\/1/)
  })

  it.each([undefined, null, 20261220, 'yesterday', '', '2026-12', '2026-02-30', '2026-13-01', '2026-12-20T10:00:00', '2026-12-20 10:00:00Z', '2026-12-20T25:00:00Z'])('refuses `issued` %j', (issued) => {
    expect(refusal({ ...listOf([]), issued })).toBe('`issued` is not a date')
  })

  it('refuses an `issued` more than one day in the future', () => {
    expect(refusal(listOf([], { issued: '2026-12-22T12:00:01Z' }))).toBe('`issued` is more than a day in the future')
    expect(refusal(listOf([], { issued: '2027-01-01' }))).toBe('`issued` is more than a day in the future')
  })

  it.each([undefined, null, 'k51', { 0: 'k51' }])('refuses `keys` that is not a list: %j', (keys) => {
    expect(refusal({ ...listOf([]), keys })).toBe('`keys` is not a list')
  })

  it.each([42, null, '', 'hello', 'not a key', 'K2K4', `ipns://${keyOf('a')}`, `/ipns/${keyOf('a')}`, 'a.eth', 'k'.repeat(300), `${keyOf('a')} `])('refuses an entry that is not an IPNS key: %j', (entry) => {
    expect(refusal(listOf([keyOf('first'), entry]))).toBe('entry 1 is not an IPNS key')
  })

  it('refuses a key listed twice after both are in one spelling', () => {
    expect(refusal(listOf([keyOf('a'), keyOf('b'), keyOf('a')]))).toBe('entry 2 lists a key already listed')
    expect(refusal(listOf([keyOf('a'), peerIdOf('a')]))).toBe('entry 1 lists a key already listed')
  })

  it('refuses the whole list for one bad entry', () => {
    expect(parseBareAllowList(listOf([keyOf('a'), 'nope', keyOf('b')]), NOW).ok).toBe(false)
  })
})

describe('readAllowListText', () => {
  it('reads the JSON of a file no larger than a list may be, counted in bytes', () => {
    const text = `"${'a'.repeat(MAX_ALLOW_LIST_BYTES - 2)}"`
    expect(readAllowListText(text)).toEqual({ kind: 'ok', body: 'a'.repeat(MAX_ALLOW_LIST_BYTES - 2) })
    expect(readAllowListText(`${text} `)).toEqual({ kind: 'failed', reason: 'the list is larger than 64 KiB' })
    expect(readAllowListText(`"${'é'.repeat(MAX_ALLOW_LIST_BYTES / 2)}"`)).toEqual({ kind: 'failed', reason: 'the list is larger than 64 KiB' })
  })

  it('refuses text that is not JSON', () => {
    expect(readAllowListText('{"keys": [')).toEqual({ kind: 'failed', reason: 'the list is not JSON' })
  })
})

describe('bareAllowListUrl', () => {
  it('serves the file at the name\'s origin, whichever spelling the name came in', () => {
    const url = `https://${keyOf('list')}.ipns.orivon/allowlist.json`
    expect(bareAllowListUrl(keyOf('list'))).toBe(url)
    expect(bareAllowListUrl(peerIdOf('list'))).toBe(url)
  })

  it('has no address for a name that is not an IPNS key', () => {
    expect(bareAllowListUrl('lists.example.com')).toBeUndefined()
    expect(bareAllowListUrl('')).toBeUndefined()
  })

  it('names no list in this build until the owner publishes one, and then names a key', () => {
    expect(BARE_ALLOW_LIST_IPNS_NAME === null || bareAllowListUrl(BARE_ALLOW_LIST_IPNS_NAME) !== undefined).toBe(true)
  })
})

describe('the copy the profile keeps', () => {
  const copy = { readAt: 1_700_000_000_000, issued: 1_699_000_000_000, keys: [keyOf('a'), keyOf('b')] }

  it('reads what it wrote', () => {
    expect(parseStoredAllowList(serializeStoredAllowList(copy))).toEqual(copy)
  })

  it.each([
    ['not JSON', '{'],
    ['not an object', '[]'],
    ['another version', JSON.stringify({ version: 2, ...copy })],
    ['no read time', JSON.stringify({ version: 1, issued: 1, keys: [] })],
    ['a negative read time', JSON.stringify({ version: 1, readAt: -1, issued: 1, keys: [] })],
    ['a read time in text', JSON.stringify({ version: 1, readAt: '1', issued: 1, keys: [] })],
    ['no issue time', JSON.stringify({ version: 1, readAt: 1, keys: [] })],
    ['a key that is not one', JSON.stringify({ version: 1, readAt: 1, issued: 1, keys: ['nope'] })],
    ['a key in the other spelling', JSON.stringify({ version: 1, readAt: 1, issued: 1, keys: [peerIdOf('a')] })],
    ['a key twice', JSON.stringify({ version: 1, readAt: 1, issued: 1, keys: [keyOf('a'), keyOf('a')] })],
    ['more keys than a list may have', JSON.stringify({ version: 1, readAt: 1, issued: 1, keys: Array.from({ length: MAX_ALLOW_LIST_KEYS + 1 }, (_, index) => keyOf(String(index))) })],
    ['more text than a copy can be', ' '.repeat(2 * MAX_ALLOW_LIST_BYTES + 1)]
  ])('refuses a file with %s', (_, raw) => {
    expect(parseStoredAllowList(raw)).toBeUndefined()
  })
})
