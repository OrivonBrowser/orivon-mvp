import { describe, expect, it } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../builtin.js'
import { isReservedNamespace } from '../../integrations/reserved.js'
import { forgetCarrier, forgetFound, foundFor, foundRowId, MAX_FOUND_DOMAINS, mayBeFound, namespaceOf, readFound, recordFound, sameCarrier, setFoundState } from '../found-domains.js'
import type { FoundCarrier, FoundDomain, FoundFacts } from '../found-domains.js'

const PROXY: FoundCarrier = { kind: 'socks5', address: '127.0.0.1:9050' }
const OTHER_PROXY: FoundCarrier = { kind: 'socks5', address: '127.0.0.1:9150' }
const TUNNEL: FoundCarrier = { kind: 'integration', principal: 'integration:https://tunnel.example#carrier' }

/** The facts as main reads them, with the claims of the resolvers a test names. */
const facts = (claimed: readonly string[] = []): FoundFacts => ({
  reserved: isReservedNamespace,
  served: (domain) => BUILTIN_PROTOCOLS.some((protocol) => protocol.topLevelDomains.includes(domain.slice(1))),
  claimed: (domain) => claimed.includes(domain)
})

const found = (domain: string, carrier: FoundCarrier = PROXY, state: FoundDomain['state'] = 'on'): FoundDomain => ({ domain, carrier, foundAt: 5, state })

describe('whether a domain may be found', () => {
  it('is yes for a top-level domain the root zone does not hold and nothing answers', () => {
    expect(mayBeFound('.tunnelled', facts())).toBe(true)
    expect(mayBeFound('tunnelled', facts()), 'with no dot').toBe(true)
    expect(mayBeFound('.Tunnelled', facts()), 'in any case').toBe(true)
  })

  it('is no for a domain DNS serves', () => {
    for (const domain of ['.com', '.org', '.dev', '.xn--p1ai']) expect(mayBeFound(domain, facts()), domain).toBe(false)
  })

  it('is no for a reserved name, `.alt` among them, and for a two-letter label ISO 3166-1 holds', () => {
    for (const domain of ['.alt', '.localhost', '.example', '.invalid', '.test', '.orivon', '.local', '.arpa', '.bl', '.eh']) expect(mayBeFound(domain, facts()), domain).toBe(false)
  })

  it('is no for a domain a built-in protocol serves, which the root zone does not hold either', () => {
    expect(mayBeFound('.eth', facts())).toBe(false)
  })

  it('is no for a domain an installed name resolver claims', () => {
    expect(mayBeFound('.tunnelled', facts(['.tunnelled']))).toBe(false)
    expect(mayBeFound('.other-tld', facts(['.tunnelled']))).toBe(true)
  })

  it('is no for what is no top-level domain', () => {
    for (const domain of ['', '.', 'a.b', '.a.b', '.-bad', '.bad-', '.9lives', '*', '.with space', '.x'.padEnd(80, 'x')]) expect(mayBeFound(domain, facts()), domain).toBe(false)
  })
})

describe('recording a found domain', () => {
  it('keeps the domain in its namespace form with the carrier, the time it was found and the state on', () => {
    const result = recordFound([], { domain: 'Tunnelled', carrier: PROXY, foundAt: 7 }, facts())
    expect(result).toEqual({ ok: true, list: [{ domain: '.tunnelled', carrier: PROXY, foundAt: 7, state: 'on' }], entry: { domain: '.tunnelled', carrier: PROXY, foundAt: 7, state: 'on' } })
  })

  it('is refused for a domain that may not be found, and `.alt` is one', () => {
    for (const domain of ['.alt', '.com', '.eth', 'not a domain']) expect(recordFound([], { domain, carrier: PROXY, foundAt: 1 }, facts()), domain).toEqual({ ok: false, reason: 'unfit' })
  })

  it('is refused for a domain a record holds already, whichever carrier asks, and changes nothing', () => {
    const list = [found('.tunnelled')]
    expect(recordFound(list, { domain: '.tunnelled', carrier: PROXY, foundAt: 9 }, facts())).toEqual({ ok: false, reason: 'known' })
    expect(recordFound(list, { domain: '.tunnelled', carrier: TUNNEL, foundAt: 9 }, facts())).toEqual({ ok: false, reason: 'known' })
    expect(list).toEqual([found('.tunnelled')])
  })

  it('is refused for a carrier of no known shape', () => {
    for (const carrier of [{ kind: 'socks5', address: '' }, { kind: 'integration', principal: 'https://site.example' }, { kind: 'vpn' }, null]) {
      expect(recordFound([], { domain: '.tunnelled', carrier: carrier as never, foundAt: 1 }, facts()), JSON.stringify(carrier)).toEqual({ ok: false, reason: 'carrier' })
    }
  })

  it('is refused once the record is full, so a proxy cannot fill the list of a person who keeps none free', () => {
    const full = Array.from({ length: MAX_FOUND_DOMAINS }, (_, index) => found(`.fake-${String(index).padStart(2, '0')}x`))
    expect(recordFound(full, { domain: '.tunnelled', carrier: PROXY, foundAt: 1 }, facts())).toEqual({ ok: false, reason: 'full' })
    expect(recordFound(forgetFound(full, '.fake-00x'), { domain: '.tunnelled', carrier: PROXY, foundAt: 1 }, facts()).ok).toBe(true)
  })
})

describe('forgetting', () => {
  const list = [found('.one'), found('.two', OTHER_PROXY), found('.three', TUNNEL), found('.four', PROXY)]

  it('a domain removes its record, in any spelling of the domain, and the rest stay', () => {
    expect(forgetFound(list, '.TWO').map((entry) => entry.domain)).toEqual(['.one', '.three', '.four'])
    expect(forgetFound(list, '.none')).toEqual(list)
  })

  it('a carrier removes every record of that carrier and no other', () => {
    expect(forgetCarrier(list, PROXY).map((entry) => entry.domain)).toEqual(['.two', '.three'])
    expect(forgetCarrier(list, TUNNEL).map((entry) => entry.domain)).toEqual(['.one', '.two', '.four'])
    expect(forgetCarrier(list, { kind: 'socks5', address: '127.0.0.1:1' })).toEqual(list)
    expect(forgetCarrier(list, { kind: 'integration', principal: 'integration:https://other.example#x' })).toEqual(list)
  })

  it('compares carriers by kind and by what names them', () => {
    expect(sameCarrier(PROXY, { kind: 'socks5', address: '127.0.0.1:9050' })).toBe(true)
    expect(sameCarrier(PROXY, OTHER_PROXY)).toBe(false)
    expect(sameCarrier(TUNNEL, { kind: 'integration', principal: 'integration:https://tunnel.example#carrier' })).toBe(true)
    expect(sameCarrier(PROXY, TUNNEL)).toBe(false)
  })
})

describe('setting the state of a found domain', () => {
  it('changes that record only, and leaves the list as it was when nothing changes', () => {
    const list = [found('.one'), found('.two')]
    expect(setFoundState(list, '.two', 'off').map((entry) => [entry.domain, entry.state])).toEqual([['.one', 'on'], ['.two', 'off']])
    expect(setFoundState(list, '.two', 'on')).toBe(list)
    expect(setFoundState(list, '.none', 'off')).toBe(list)
  })
})

describe('the record found for a host', () => {
  const list = [found('.tunnelled'), found('.other-tld', TUNNEL)]

  it('is the one whose domain is the host\'s top-level domain, in any spelling of the host', () => {
    for (const host of ['shop.tunnelled', 'a.b.tunnelled', 'SHOP.Tunnelled', 'shop.tunnelled.', 'shop.tunnelled:8080', 'a..tunnelled']) expect(foundFor(list, host)?.domain, host).toBe('.tunnelled')
    expect(foundFor(list, 'x.other-tld')?.carrier).toEqual(TUNNEL)
  })

  it('is none for a host under no found domain, an address and a single label', () => {
    for (const host of ['shop.example.com', 'tunnelled', '127.0.0.1', '[::1]', 'tunnelled.example', '']) expect(foundFor(list, host), host).toBeUndefined()
  })

  it('names the engine row the name router is given', () => {
    expect(foundRowId('.tunnelled')).toBe('found:.tunnelled')
  })
})

describe('reading a record', () => {
  it('takes the records this build writes and nothing else, so a record of a shape it does not know never acts', () => {
    const good = { domain: '.tunnelled', carrier: PROXY, foundAt: 3, state: 'off' }
    expect(readFound(good)).toEqual(good)
    expect(readFound({ ...good, extra: 1 })).toEqual(good)
    for (const bad of [null, 'text', [], { ...good, domain: 'tunnelled' }, { ...good, domain: '.Tunnelled' }, { ...good, state: 'paused' }, { ...good, foundAt: -1 }, { ...good, foundAt: '3' }, { ...good, carrier: { kind: 'vpn', address: 'x' } }, { ...good, carrier: undefined }]) {
      expect(readFound(bad), JSON.stringify(bad)).toBeUndefined()
    }
  })

  it('names a namespace by its label alone', () => {
    expect(namespaceOf('.Tunnelled')).toBe('.tunnelled')
    expect(namespaceOf('tunnelled')).toBe('.tunnelled')
    expect(namespaceOf('a.b')).toBeUndefined()
  })
})
