import { describe, expect, it } from 'vitest'
import { MAX_DNS_NAME, dnsName, isDnsLabel, nameRefusal, type NameRefusal } from '../dns-name.js'
import { RESERVED_TOP_LEVEL_DOMAINS } from '../reserved-top-level-domains.js'

// The one rule for a name a manifest, a declaration or a catalogue feed writes. Three floors (`feedFloor`, `domainFloor`, `declarationFloor`) state the
// strictest reading each of those readers must keep for its own input, and the URL parser is a fourth reading; over one corpus the rule is shown to refuse
// at least what each floor refuses and everything the URL parser refuses or reads as another host. The lookup grammar (`dnsName`, `isDnsLabel`) is
// shown to answer as it does, since it decides where a lookup goes.

const LABEL_63 = 'a'.repeat(63)
const LONGEST = `${LABEL_63}.${LABEL_63}.${LABEL_63}.${'a'.repeat(57)}.sol`
const TOO_LONG = `${LABEL_63}.${LABEL_63}.${LABEL_63}.${'a'.repeat(58)}.sol`

/** The strictest reading of a catalogue feed entry's name: what a feed reader must refuse. */
function feedFloor (value: string): boolean {
  return value.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,8}[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)
}

/** The strictest reading of `Manifest.domain` and `otherDomains`: what a manifest reader must refuse. */
function domainFloor (value: string): boolean {
  if (value.length === 0 || value.length > 253) return false
  let canonical: string
  try {
    canonical = new URL(`https://${value}`).hostname
  } catch {
    return false
  }
  if (canonical !== value) return false
  const labels = value.split('.')
  if (labels.length < 2 || !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return false
  const last = labels[labels.length - 1] as string
  return !/^[0-9]+$/.test(last) && last !== 'localhost' && last !== 'orivon'
}

/** The strictest reading of a declaration's `address` when it is a name: the top-level domain it ends in, or undefined when it is not one. */
function declarationTop (value: string): string | undefined {
  if (value.length > 253) return undefined
  const labels = value.split('.')
  const top = labels.pop()
  return top !== undefined && labels.length > 0 && labels.every((label) => /^[a-z0-9-]{1,63}$/.test(label)) && /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(top) ? top : undefined
}
const declarationFloor = (value: string): boolean => {
  const top = declarationTop(value)
  return top !== undefined && !RESERVED_TOP_LEVEL_DOMAINS.has(top)
}

/** The URL parser's reading: a name it refuses, or reads as another host. */
function urlParserRefuses (value: string): boolean {
  try {
    return new URL(`https://${value}`).hostname !== value
  } catch {
    return true
  }
}

/** One input, and what the one rule answers: `undefined` for a name, else the closed word (and the top-level domain for `reserved`). */
const CORPUS: ReadonlyArray<readonly [string, string, NameRefusal | undefined]> = [
  ['a name under a top-level domain of letters', 'scores.sol', undefined],
  ['a name with labels under .eth', 'attila.orivonstack.eth', undefined],
  ['a name under a top-level domain the DNS holds', 'scores.example.com', undefined],
  ['two labels', 'a.b', undefined],
  ['a name of digits and hyphens in its labels', '1-2.3-4.sol', undefined],
  ['a hyphen inside a label, in positions three and four', 'ab--cd.sol', undefined],
  ['punycode a URL parser reads', 'xn--bcher-kva.com', undefined],
  ['an internationalised top-level domain, as punycode', 'node.xn--p1ai', undefined],
  ['a label of 63 characters', `${LABEL_63}.sol`, undefined],
  ['a name of 253 characters', LONGEST, undefined],
  ['nine labels', 'a.a.a.a.a.a.a.a.sol', undefined],
  ['nothing', '', { why: 'length' }],
  ['a name of 254 characters', TOO_LONG, { why: 'length' }],
  ['invalid punycode, as a first label', 'xn--a.sol', { why: 'host' }],
  ['invalid punycode, as a first label under .eth', 'xn--zz.eth', { why: 'host' }],
  ['an empty punycode label', 'xn--.sol', { why: 'host' }],
  ['invalid punycode, as the top-level domain', 'a.xn--a', { why: 'host' }],
  ['a space', 'scores .sol', { why: 'host' }],
  ['a top-level domain of digits', 'scores.123', { why: 'host' }],
  ['a hexadecimal number as the top-level domain', 'a.0x1', { why: 'host' }],
  ['capitals', 'Scores.sol', { why: 'spelling' }],
  ['a top-level domain in capitals', 'scores.SOL', { why: 'spelling' }],
  ['a scheme', 'https://scores.sol', { why: 'spelling' }],
  ['a port', 'scores.sol:443', { why: 'spelling' }],
  ['a path', 'scores.sol/score', { why: 'spelling' }],
  ['a query', 'scores.sol?a', { why: 'spelling' }],
  ['a fragment', 'scores.sol#a', { why: 'spelling' }],
  ['a user', 'u@scores.sol', { why: 'spelling' }],
  ['a tab', 'sco\tres.sol', { why: 'spelling' }],
  ['a name that is not ASCII', 'scorès.sol', { why: 'spelling' }],
  ['an address the URL parser rewrites', '127.1', { why: 'spelling' }],
  ['one label', 'sol', { why: 'labels' }],
  ['one label, localhost', 'localhost', { why: 'labels' }],
  ['an IPv6 literal in brackets', '[::1]', { why: 'labels' }],
  ['an empty label', 'scores..sol', { why: 'labels' }],
  ['a leading dot', '.scores.sol', { why: 'labels' }],
  ['a trailing dot', 'scores.sol.', { why: 'labels' }],
  ['a label of 64 characters', `${LABEL_63}a.sol`, { why: 'labels' }],
  ['a top-level domain of 64 characters', `scores.${LABEL_63}a`, { why: 'labels' }],
  ['a hyphen at the end of a label', 'scores-.sol', { why: 'labels' }],
  ['a hyphen at the start of a label', '-scores.sol', { why: 'labels' }],
  ['a hyphen at the end of the top-level domain', 'scores.so-', { why: 'labels' }],
  ['an underscore', 'sc_ores.sol', { why: 'labels' }],
  ['ten labels', 'a.a.a.a.a.a.a.a.a.sol', { why: 'labels' }],
  ['an IPv4 address', '127.0.0.1', { why: 'number' }],
  ['an IPv4 address of a private range', '10.0.0.1', { why: 'number' }],
  ['a top-level domain that starts with a digit', 'scores.1a', { why: 'number' }],
  ['a name under localhost', 'scores.localhost', { why: 'reserved', top: 'localhost' }],
  ['a name under test', 'scores.test', { why: 'reserved', top: 'test' }],
  ['a name under example', 'scores.example', { why: 'reserved', top: 'example' }],
  ['a name under invalid', 'scores.invalid', { why: 'reserved', top: 'invalid' }],
  ['a name under home.arpa', 'scores.home.arpa', { why: 'reserved', top: 'arpa' }],
  ['a name under orivon', 'scores.orivon', { why: 'reserved', top: 'orivon' }],
  ['a name under local', 'scores.local', { why: 'reserved', top: 'local' }]
]

describe('the one name rule', () => {
  it.each(CORPUS)('answers %s', (_what, value, refusal) => {
    expect(nameRefusal(value)).toEqual(refusal)
  })

  it('counts the longest name at 253 characters and the next at 254', () => {
    expect([LONGEST.length, TOO_LONG.length, MAX_DNS_NAME]).toEqual([253, 254, 253])
  })

  it.each([...RESERVED_TOP_LEVEL_DOMAINS])('refuses a name under .%s, naming it', (top) => {
    expect(nameRefusal(`scores.${top}`)).toEqual({ why: 'reserved', top })
  })

  it('refuses everything the URL parser refuses or reads as another host', () => {
    for (const [what, value] of CORPUS) {
      if (urlParserRefuses(value)) expect(nameRefusal(value), what).toBeDefined()
    }
  })

  it('refuses whatever any floor refuses', () => {
    for (const [what, value] of CORPUS) {
      if (!feedFloor(value) || !domainFloor(value) || !declarationFloor(value)) expect(nameRefusal(value), what).toBeDefined()
    }
  })

  it('reads as a name only what every floor reads, and the URL parser reads back unchanged', () => {
    for (const [what, value, refusal] of CORPUS) {
      if (refusal !== undefined) continue
      expect([feedFloor(value), domainFloor(value), declarationFloor(value), urlParserRefuses(value)], what).toEqual([true, true, true, false])
    }
  })

  it('refuses an input that only some floors read, and names those floors', () => {
    // Each row is an input the rule refuses although a floor reads it: the rule is the stricter reading there.
    const floorsReading = (value: string): readonly string[] => [
      feedFloor(value) ? 'feed' : '',
      domainFloor(value) ? 'domain' : '',
      declarationFloor(value) ? 'declaration' : ''
    ].filter((reader) => reader !== '')
    // The domain floor is the URL parser of the engine, and engines differ on these two.
    for (const value of ['xn--a.sol', 'xn--zz.eth']) expect(floorsReading(value).filter((reader) => reader !== 'domain')).toEqual(['feed', 'declaration'])
    expect(floorsReading('scores-.sol')).toEqual(['declaration'])
    expect(floorsReading('-scores.sol')).toEqual(['declaration'])
    expect(floorsReading('scores.example')).toEqual(['feed', 'domain'])
    expect(floorsReading('scores.local')).toEqual(['feed', 'domain'])
    expect(floorsReading('scores.1a')).toEqual(['domain'])
    expect(floorsReading('a.a.a.a.a.a.a.a.a.sol')).toEqual(['domain', 'declaration'])
    for (const value of ['xn--a.sol', 'xn--zz.eth', 'scores-.sol', '-scores.sol', 'scores.example', 'scores.local', 'scores.1a', 'a.a.a.a.a.a.a.a.a.sol']) expect(nameRefusal(value), value).toBeDefined()
  })
})

describe('the lookup grammar, which decides where a lookup goes', () => {
  it.each([
    ['a name in capitals is lowered', 'Docs.Example', 'docs.example'],
    ['a name under a reserved top-level domain is kept', 'docs.localhost', 'docs.localhost'],
    ['a label a URL parser refuses is kept', 'xn--a.sol', 'xn--a.sol'],
    ['digits and dots are kept', '1.2.3.4', '1.2.3.4'],
    ['ten labels are kept', 'a.a.a.a.a.a.a.a.a.sol', 'a.a.a.a.a.a.a.a.a.sol'],
    ['a name of 253 characters is kept', LONGEST, LONGEST]
  ])('reads %s', (_what, value, expected) => {
    expect(dnsName(value)).toBe(expected)
  })

  it.each([
    ['one label', 'sol'],
    ['an empty label', 'a..sol'],
    ['a hyphen at the end of a label', 'scores-.sol'],
    ['a hyphen at the start of a label', '-scores.sol'],
    ['a label of 64 characters', `${LABEL_63}a.sol`],
    ['a name of 254 characters', TOO_LONG],
    ['a port', 'scores.sol:443']
  ])('refuses %s', (_what, value) => {
    expect(dnsName(value)).toBeUndefined()
  })

  it('reads a label', () => {
    expect([isDnsLabel('a'), isDnsLabel('a-b'), isDnsLabel('-a'), isDnsLabel('a-'), isDnsLabel(LABEL_63), isDnsLabel(`${LABEL_63}a`), isDnsLabel('A')]).toEqual([true, true, false, false, true, false, false])
  })
})
