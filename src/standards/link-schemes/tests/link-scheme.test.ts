import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import bitcoin from '../bitcoin.json'
import { LINK_SCHEMES, linkSchemeFile } from '../index.js'
import { LINK_SCHEME_FORMAT, validateLinkScheme } from '../link-scheme.js'
import magnet from '../magnet.json'
import mailto from '../mailto.json'
import nostr from '../nostr.json'
import { sizeFits } from '../link-values.js'

const DIRECTORY = join(import.meta.dirname, '..')

const errorsOf = (input: unknown): readonly string[] => {
  const result = validateLinkScheme(input)
  return result.ok ? [] : result.errors
}

/** A copy of `base` with the member at `path` (keys joined by dots, a list's index as a key) set to `value`, or removed when `value` is undefined. */
function edit (base: unknown, path: string, value: unknown): unknown {
  const copy = structuredClone(base) as Record<string, unknown>
  const keys = path.split('.')
  let at = copy
  for (const key of keys.slice(0, -1)) at = at[key] as Record<string, unknown>
  const last = keys[keys.length - 1]!
  if (value === undefined) delete at[last]
  else at[last] = value
  return copy
}

describe('the link-scheme files Orivon defines', () => {
  it('are one JSON file each, named after the scheme, listed in page order and valid as they stand', () => {
    const names = readdirSync(DIRECTORY).filter((name) => name.endsWith('.json')).map((name) => name.replace(/\.json$/, '')).sort()
    expect(LINK_SCHEMES.map((one) => one.scheme).sort()).toEqual(names)
    expect(LINK_SCHEMES.map((one) => one.scheme)).toEqual(['magnet', 'bitcoin', 'nostr', 'mailto'])
    for (const name of names) {
      const text = JSON.parse(readFileSync(join(DIRECTORY, `${name}.json`), 'utf8')) as unknown
      expect(validateLinkScheme(text), name).toMatchObject({ ok: true })
      expect(linkSchemeFile(name)?.format, name).toBe(LINK_SCHEME_FORMAT)
    }
    expect(linkSchemeFile('https')).toBeUndefined()
  })

  it('say what the Link schemes page says each scheme opens, in at most 80 characters', () => {
    expect(LINK_SCHEMES.map((one) => one.about)).toEqual([
      'Links that start a file download from a peer-to-peer network.',
      'Links that ask for a Bitcoin payment.',
      'Links to a Nostr profile or post.',
      'Links that start an email.'
    ])
  })
})

describe('validateLinkScheme: one refused file per rule', () => {
  const cases: Array<[string, unknown, string]> = [
    ['a file that is not an object', 'magnet', 'must be an object'],
    ['a field the format does not know', edit(mailto, 'extra', 1), 'unknown field "extra"'],
    ['a missing vectors member', edit(mailto, 'vectors', undefined), 'vectors: required'],
    ['another format', edit(mailto, 'format', 'orivon-link-scheme/2'), 'format: must be'],
    ['a scheme in capitals', edit(mailto, 'scheme', 'Mailto'), 'scheme: must be a lower case URL scheme'],
    ['a scheme of 32 characters', edit(mailto, 'scheme', `a${'b'.repeat(31)}`), 'scheme: must be a lower case URL scheme'],
    ['no words for the page', edit(mailto, 'about', ''), 'about: must be text of 1 to 80 characters'],
    ['words of 81 characters', edit(mailto, 'about', 'a'.repeat(81)), 'about: must be text of 1 to 80 characters'],
    ['words with a control character', edit(mailto, 'about', 'a\nb'), 'about: must be text'],
    ['a longest link of 0', edit(bitcoin, 'maxLength', 0), 'maxLength: must be a whole number from 1 to 4096'],
    ['a longest link above what is ever routed', edit(bitcoin, 'maxLength', 4097), 'maxLength: must be a whole number from 1 to 4096'],
    ['ascii that is false', edit(bitcoin, 'ascii', false), 'ascii: must be true'],
    ['a fragment that is allowed', edit(bitcoin, 'fragment', 'allow'), 'fragment: must be "refuse"'],
    ['agree that is false', edit(bitcoin, 'agree', false), 'agree: must be true'],
    ['agree with no value that carries a tag', edit(magnet, 'agree', true), 'agree: no value carries a tag'],
    ['a path that is a word', edit(bitcoin, 'path', 'any'), 'path: must be an object'],
    ['a path with no values', edit(bitcoin, 'path.values', []), 'path.values: must be a list of 1 to 8 entries'],
    ['an optional path that is false', edit(bitcoin, 'path.optional', false), 'path.optional: must be true'],
    ['a path value of a kind a path does not read', edit(bitcoin, 'path.values.0', { url: { schemes: ['wss'] } }), 'must be one value kind of'],
    ['a path value with two kinds', edit(bitcoin, 'path.values.0', { pattern: 'a', decimal: { places: 1, max: 1 } }), 'unknown field'],
    ['a query that is a word', edit(bitcoin, 'query', 'strict'), 'query: must be an object'],
    ['a query decoded some other way', edit(bitcoin, 'query.decode', 'lenient'), 'query.decode: form or strict'],
    ['query names that are neither exact nor any-case', edit(bitcoin, 'query.names', 'lower'), 'query.names: exact or any-case'],
    ['an other that is neither refuse nor plain', edit(bitcoin, 'query.other', 'allow'), 'query.other: refuse or plain'],
    ['a name pattern that is anchored', edit(bitcoin, 'query.name', '^[a-z]+$'), 'the reader anchors a pattern'],
    ['a name pattern that is no expression', edit(bitcoin, 'query.name', '[a-'), 'not a regular expression'],
    ['a refused prefix in capitals', edit(bitcoin, 'query.refuse', ['REQ-']), 'query.refuse[0]: a prefix of lower case name characters'],
    ['no parameters', edit(bitcoin, 'query.params', {}), 'query.params: 1 to 32 parameters'],
    ['a parameter name with a space', edit(bitcoin, 'query.params.a b', {}), 'is not a parameter name'],
    ['a capital in a parameter name', edit(bitcoin, 'query.params.Label', {}), 'is not a parameter name'],
    ['a parameter with a min above its max', edit(bitcoin, 'query.params.label', { min: 3, max: 2 }), 'min is above max'],
    ['a parameter with a max of 0', edit(bitcoin, 'query.params.label', { max: 0 }), 'query.params.label.max: must be a whole number from 1 to 64'],
    ['a parameter with a text rule of its own making', edit(bitcoin, 'query.params.label.text', 'any'), 'text: plain or spelled'],
    ['a parameter with no kind in its list', edit(bitcoin, 'query.params.amount.values', []), 'must be a list of 1 to 8 entries'],
    ['a count on a kind outside a parameter', edit(bitcoin, 'path.values.0.max', 1), 'unknown field "max"'],
    ['a count of 0 on a kind', edit(magnet, 'query.params.xt.values.0.max', 0), 'max: must be a whole number from 1 to 64'],
    ['a need the query does not have', edit(bitcoin, 'needs', ['lightning', 'tip']), 'is not a parameter of the query'],
    ['a need of the path when the path is never empty', edit(nostr, 'needs', ['']), 'the path is not optional'],
    ['a need listed twice', edit(bitcoin, 'needs', ['lno', 'lno']), 'is listed twice'],
    ['a need that is a number', edit(bitcoin, 'needs', [1]), 'a parameter name, or "" for the path'],
    ['no needs at all', edit(bitcoin, 'needs', []), 'needs: must be a list of 1 to 16 entries'],
    ['an ask field in capitals', edit(mailto, 'ask', ['Attach']), 'ask[0]: a field name in lower case'],
    ['an ask field listed twice', edit(mailto, 'ask', ['attach', 'attach']), 'is listed twice'],
    ['no vectors of one list', edit(mailto, 'vectors.refused', undefined), 'vectors.refused: required'],
    ['a vector list that is a word', edit(mailto, 'vectors.handed', 'mailto:a@b.example'), 'vectors.handed: a list of at most 64 links'],
    ['a vector that is empty', edit(mailto, 'vectors.refused.0', ''), 'a link of 1 to 8192 characters'],
    ['no link handed out', edit(mailto, 'vectors.handed', []), 'vectors.handed: at least one link read when handed out'],
    ['no link refused or asked about', edit(edit(mailto, 'vectors.refused', []), 'vectors.asks', []), 'vectors.refused: at least one link refused or asked about'],
    ['a link read that is of another scheme', edit(mailto, 'vectors.handed.0', 'tel:+15555550100'), 'begins with the scheme and a colon'],
    ['an asks vector of another scheme', edit(mailto, 'vectors.asks.0', 'https://a.example/?attach=1'), 'begins with the scheme and a colon']
  ]

  it.each(cases)('refuses %s', (_name, input, fragment) => {
    const errors = errorsOf(input)
    expect(errors.length, fragment).toBeGreaterThan(0)
    expect(errors.some((error) => error.includes(fragment)), `${fragment} in ${errors.join(' | ')}`).toBe(true)
  })

  const kinds: Array<[string, unknown, string]> = [
    ['a pattern anchored at the start', edit(bitcoin, 'query.params.lno.values.0.pattern', '^lno'), 'the reader anchors a pattern'],
    ['a pattern anchored at the end', edit(bitcoin, 'query.params.lno.values.0.pattern', 'lno$'), 'the reader anchors a pattern'],
    ['a pattern with a repeated group that holds a quantifier', edit(bitcoin, 'query.params.lno.values.0.pattern', '(a+)+'), 'no repeated group that holds a quantifier'],
    ['a pattern with a look-ahead', edit(bitcoin, 'query.params.lno.values.0.pattern', 'a(?=b)'), 'no look-around'],
    ['a pattern with a back reference', edit(bitcoin, 'query.params.lno.values.0.pattern', '(a)\\1'), 'no back reference'],
    ['a pattern that is empty', edit(bitcoin, 'query.params.lno.values.0.pattern', ''), 'a pattern of 1 to 256 characters'],
    ['a pattern of 257 characters', edit(bitcoin, 'query.params.lno.values.0.pattern', 'a'.repeat(257)), 'a pattern of 1 to 256 characters'],
    ['a flag other than i', edit(bitcoin, 'query.params.lno.values.0.flags', 'u'), 'flags: only "i"'],
    ['a tag in capitals', edit(bitcoin, 'query.params.lno.values.0.tag', 'Main'), 'tag: a tag of lower case letters'],
    ['a decimal with no places', edit(bitcoin, 'query.params.amount.values.0.decimal.places', 0), 'places: must be a whole number from 1 to 18'],
    ['a decimal with a max of 0', edit(bitcoin, 'query.params.amount.values.0.decimal.max', 0), 'decimal.max: must be a whole number'],
    ['a bech32 text shorter than a bech32 text can be', edit(bitcoin, 'path.values.0.bech32.max', 7), 'bech32.max: must be a whole number from 8 to 4096'],
    ['a bech32 variant of another name', edit(bitcoin, 'path.values.0.bech32.variant', 'bech64'), 'variant: bech32, bech32m or any'],
    ['a human-readable part with a space', edit(bitcoin, 'path.values.0.bech32.hrp', { 'b c': 'main' }), 'is not a name'],
    ['a human-readable part with no tag', edit(bitcoin, 'path.values.0.bech32.hrp', { bc: '' }), 'a tag of lower case letters'],
    ['a human-readable part pattern that is no expression', edit(bitcoin, 'path.values.0.bech32.hrp', { '/[a-/': 'main' }), 'not a regular expression'],
    ['no human-readable part listed', edit(bitcoin, 'path.values.0.bech32.hrp', {}), '1 to 8 entries'],
    ['a version above what five bits hold', edit(bitcoin, 'path.values.0.bech32.version', 32), 'must be a whole number from 0 to 31'],
    ['a word count that is negative', edit(bitcoin, 'path.values.0.bech32.words', -1), 'must be a whole number from 0 to 4096'],
    ['a byte count list of nine', edit(bitcoin, 'path.values.0.bech32.bytes', [1, 2, 3, 4, 5, 6, 7, 8, 9]), 'bytes: a list of 1 to 8 whole numbers'],
    ['a byte range with a min above its max', edit(bitcoin, 'path.values.1.bech32.bytes', { min: 9, max: 2 }), 'min is above max'],
    ['a byte range with neither bound', edit(bitcoin, 'path.values.1.bech32.bytes', {}), 'a range needs a min or a max'],
    ['an entry type above a byte', edit(nostr, 'path.values.2.bech32.entries.256', { bytes: 1 }), 'a type is a byte'],
    ['an entry with a member it does not know', edit(nostr, 'path.values.2.bech32.entries.0', { size: 32 }), 'unknown field "size"'],
    ['an entry with values and no text', edit(nostr, 'path.values.2.bech32.entries.1.text', undefined), 'need the entry read as text'],
    ['an entry read as text of another kind', edit(nostr, 'path.values.2.bech32.entries.1.text', 'latin1'), 'text: ascii or utf8'],
    ['an entry value of a kind an entry does not read', edit(nostr, 'path.values.2.bech32.entries.1.values.0', { bech32: { max: 8, variant: 'any' } }), 'must be one value kind of pattern, decimal, url'],
    ['an entry with no types listed', edit(nostr, 'path.values.2.bech32.entries', {}), '1 to 8 types'],
    ['a base58check payload with no versions', edit(bitcoin, 'path.values.2.base58check.versions', {}), '1 to 8 entries'],
    ['a base58check version above a byte', edit(bitcoin, 'path.values.2.base58check.versions.256', 'main'), 'is not a byte'],
    ['a base58check payload with no size', edit(bitcoin, 'path.values.2.base58check.bytes', undefined), 'bytes: required'],
    ['a base58check text length that is no size', edit(bitcoin, 'path.values.2.base58check.length', 'long'), 'must be an object'],
    ['a URL with no scheme listed', edit(nostr, 'path.values.2.bech32.entries.1.values.0.url.schemes', []), 'url.schemes: 1 to 4 lower case URL schemes']
  ]

  it.each(kinds)('refuses %s', (_name, input, fragment) => {
    const errors = errorsOf(input)
    expect(errors.some((error) => error.includes(fragment)), `${fragment} in ${errors.join(' | ')}`).toBe(true)
  })

  it('names every problem of a file at once', () => {
    const errors = errorsOf(edit(edit(mailto, 'scheme', 'Mailto'), 'about', ''))
    expect(errors.length).toBeGreaterThanOrEqual(2)
  })
})

describe('sizeFits', () => {
  it('reads a number as exactly that, a list as one of, and a range as bounds', () => {
    expect([sizeFits(32, 32), sizeFits(32, 31)]).toEqual([true, false])
    expect([sizeFits([20, 32], 20), sizeFits([20, 32], 21)]).toEqual([true, false])
    expect([sizeFits({ min: 2, max: 40 }, 2), sizeFits({ min: 2, max: 40 }, 41), sizeFits({ min: 2 }, 1000), sizeFits({ max: 3 }, 0)]).toEqual([true, false, true, true])
  })
})
