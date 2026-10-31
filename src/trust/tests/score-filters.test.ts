import { describe, expect, it } from 'vitest'
import { FILTERS_SUBJECT, MAX_FILTER_RULES, NO_FILTERS, filterMatcher, listsInUse, parseFilters } from '../score-filters.js'
import type { ScoreFilters } from '../score-filters.js'

const file = (rules: unknown, extra: Record<string, unknown> = {}): unknown => ({ standard: 'orivon-web3-score/1', subject: FILTERS_SUBJECT, updated: '2026-10-20', rules, ...extra })
const hostRule = (value: string, kind = 'tracker'): Record<string, unknown> => ({ match: 'host-suffix', value, kind })
const prefixRule = (value: string, kind = 'ad'): Record<string, unknown> => ({ match: 'url-prefix', value, kind })

function parsed (rules: unknown): ScoreFilters {
  const read = parseFilters(file(rules))
  if (read.kind !== 'ok') throw new Error(read.reason)
  return read.filters
}

describe('parseFilters: what a list may hold', () => {
  it('reads both kinds of rule, with the note a provider gave', () => {
    const read = parseFilters(file([{ ...hostRule('Tracker.example'), note: 'Sells browsing.' }, prefixRule('https://cdn.example/ads/', 'malicious-script')]))
    expect(read).toEqual({ kind: 'ok', filters: {
      updated: '2026-10-20',
      skipped: 0,
      rules: [
        { match: 'host-suffix', value: 'tracker.example', kind: 'tracker', note: 'Sells browsing.' },
        { match: 'url-prefix', value: 'https://cdn.example/ads/', kind: 'malicious-script', note: undefined }
      ]
    } })
  })

  it('writes a prefix that names only a host with the slash that ends the host, so it cannot match a longer host', () => {
    const rules = parsed([prefixRule('https://ads.example')]).rules
    expect(rules[0]?.value).toBe('https://ads.example/')
  })

  it('refuses a file that is not this standard, a list of another subject, a missing date and rules that are not a list', () => {
    expect(parseFilters(null).kind).toBe('malformed')
    expect(parseFilters(file([], { standard: 'orivon-web3-score/2' })).kind).toBe('malformed')
    expect(parseFilters(file([], { subject: 'website' })).kind).toBe('malformed')
    expect(parseFilters(file([], { updated: '20 October' })).kind).toBe('malformed')
    expect(parseFilters(file([], { updated: '2026-13-45' })).kind).toBe('malformed')
    expect(parseFilters(file({})).kind).toBe('malformed')
    expect(parseFilters(file(undefined)).kind).toBe('malformed')
  })

  it('takes a list of exactly the most rules and refuses one more, with the whole file', () => {
    const rule = (n: number): Record<string, unknown> => hostRule(`t${String(n)}.example`)
    expect(parseFilters(file(Array.from({ length: MAX_FILTER_RULES }, (_, n) => rule(n)))).kind).toBe('ok')
    const over = parseFilters(file(Array.from({ length: MAX_FILTER_RULES + 1 }, (_, n) => rule(n))))
    expect(over).toMatchObject({ kind: 'malformed' })
  })

  it('refuses the whole file for one rule that breaks the standard, so no rule stands alone it was not meant to', () => {
    for (const broken of [
      'tracker.example',
      null,
      { match: 'host-suffix', kind: 'tracker' },
      { match: 'host-suffix', value: 7, kind: 'tracker' },
      { ...hostRule('tracker.example'), note: 'x'.repeat(301) },
      { ...hostRule('tracker.example'), note: 4 },
      hostRule('com'),
      hostRule('.tracker.example'),
      hostRule('*.tracker.example'),
      hostRule('tracker.example.'),
      hostRule('a b.example'),
      hostRule('203.0.113.7'),
      hostRule('bücher.example'),
      hostRule(`${'a'.repeat(64)}.example`),
      prefixRule('ads.example/x'),
      prefixRule('ftp://ads.example/x'),
      prefixRule('https://user:pass@ads.example/x'),
      prefixRule('https://ads.example/x#frag'),
      prefixRule('https://ads.example/x#'),
      prefixRule('https:///x'),
      prefixRule(' https://ads.example/x'),
      prefixRule('https://ads.example/x '),
      prefixRule('https:\\\\ads.example/x'),
      prefixRule(`https://ads.example/${'a'.repeat(2048)}`)
    ]) {
      expect(parseFilters(file([hostRule('fine.example'), broken])).kind, JSON.stringify(broken)).toBe('malformed')
    }
  })

  it('reads past a rule of a match or a kind it does not know, and counts it, so a later addition neither rejects the list nor blocks by a rule this client cannot read', () => {
    const read = parseFilters(file([hostRule('tracker.example'), { match: 'regex', value: '.*', kind: 'tracker' }, hostRule('ads.example', 'popup'), prefixRule('https://x.example/y', 'allow')]))
    expect(read).toMatchObject({ kind: 'ok', filters: { skipped: 3 } })
    expect(read.kind === 'ok' && read.filters.rules.map((rule) => rule.value)).toEqual(['tracker.example'])
  })
})

describe('filterMatcher: what a list blocks', () => {
  it('matches a host-suffix rule at the host and at every host below it, and nowhere else', () => {
    const match = filterMatcher([parsed([hostRule('tracker.example')])])
    expect(match('https://tracker.example/pixel.gif')).toEqual({ kind: 'tracker', match: 'host-suffix' })
    expect(match('https://a.b.tracker.example/x')).toEqual({ kind: 'tracker', match: 'host-suffix' })
    expect(match('wss://cdn.tracker.example:8443/socket')).toEqual({ kind: 'tracker', match: 'host-suffix' })
    expect(match('https://nottracker.example/x')).toBeUndefined()
    expect(match('https://tracker.example.evil.test/x')).toBeUndefined()
    expect(match('https://example/x')).toBeUndefined()
    expect(match('https://other.example/tracker.example')).toBeUndefined()
  })

  it('reads a host written with a trailing dot, which names the same host', () => {
    expect(filterMatcher([parsed([hostRule('tracker.example')])])('https://tracker.example./x')).toEqual({ kind: 'tracker', match: 'host-suffix' })
  })

  it('matches a url-prefix rule by the start of the address, at that host and port only', () => {
    const match = filterMatcher([parsed([prefixRule('https://cdn.example/ads/'), prefixRule('http://cdn.example:8080/t?'), prefixRule('https://bare.example')])])
    expect(match('https://cdn.example/ads/banner.js')).toEqual({ kind: 'ad', match: 'url-prefix' })
    expect(match('https://cdn.example/ads/')).toEqual({ kind: 'ad', match: 'url-prefix' })
    expect(match('https://cdn.example/adsense/x')).toBeUndefined()
    expect(match('https://cdn.example/lib.js')).toBeUndefined()
    expect(match('http://cdn.example/ads/banner.js')).toBeUndefined()
    expect(match('http://cdn.example:8080/t?id=4')).toEqual({ kind: 'ad', match: 'url-prefix' })
    expect(match('http://cdn.example:9090/t?id=4')).toBeUndefined()
    expect(match('https://bare.example/anything')).toEqual({ kind: 'ad', match: 'url-prefix' })
    expect(match('https://bare.example.evil.test/anything')).toBeUndefined()
  })

  it('names the kind of the rule that matched, the first provider\'s when two do', () => {
    const first = parsed([hostRule('both.example', 'ad')])
    const second = parsed([hostRule('both.example', 'malicious-script'), hostRule('only-second.example', 'malicious-script')])
    const match = filterMatcher([first, second])
    expect(match('https://both.example/x')?.kind).toBe('ad')
    expect(match('https://only-second.example/x')?.kind).toBe('malicious-script')
  })

  it('answers nothing for an address that is not one, and for lists with no rule', () => {
    expect(filterMatcher([parsed([hostRule('tracker.example')])])('not an address')).toBeUndefined()
    expect(filterMatcher([parsed([])])).toBe(NO_FILTERS)
    expect(filterMatcher([])).toBe(NO_FILTERS)
  })

  it('holds the full 20,000 rules of a list and finds one in a time no request would notice', () => {
    const rules = Array.from({ length: MAX_FILTER_RULES }, (_, n) => (n % 2 === 0 ? hostRule(`t${String(n)}.tracker.example`) : prefixRule(`https://cdn${String(n)}.example/a/`)))
    const match = filterMatcher([parsed(rules)])
    const began = performance.now()
    for (let n = 0; n < 2_000; n++) match(`https://page${String(n)}.example/lib.js`)
    expect(performance.now() - began).toBeLessThan(500)
    expect(match('https://cdn19999.example/a/x.js')).toEqual({ kind: 'ad', match: 'url-prefix' })
    expect(match('https://x.t19998.tracker.example/')?.kind).toBe('tracker')
  })
})

describe('listsInUse: the union of the providers that are on, less the ones whose block list is off', () => {
  const [a, b, c] = [parsed([hostRule('a.example')]), parsed([hostRule('b.example')]), parsed([hostRule('c.example')])] as [ScoreFilters, ScoreFilters, ScoreFilters]
  const held = new Map([['a', a], ['b', b], ['c', c]])

  it('lists each provider that is on and holds a list, in the person\'s order', () => {
    expect(listsInUse([{ id: 'b' }, { id: 'a' }], held, new Set())).toEqual([b, a])
  })

  it('leaves out a provider whose switch is off, and keeps the others', () => {
    expect(listsInUse([{ id: 'a' }, { id: 'b' }, { id: 'c' }], held, new Set(['b']))).toEqual([a, c])
  })

  it('leaves out a provider that publishes no list and one that is not on', () => {
    expect(listsInUse([{ id: 'a' }, { id: 'none' }], held, new Set())).toEqual([a])
    expect(listsInUse([{ id: 'a' }], new Map([['c', c]]), new Set())).toEqual([])
    expect(listsInUse([], held, new Set())).toEqual([])
  })

  it('blocks nothing once every provider\'s switch is off', () => {
    const match = filterMatcher(listsInUse([{ id: 'a' }, { id: 'b' }], held, new Set(['a', 'b'])))
    expect(match('https://a.example/x')).toBeUndefined()
    expect(match('https://b.example/x')).toBeUndefined()
  })
})
