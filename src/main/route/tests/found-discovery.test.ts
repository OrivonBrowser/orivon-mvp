import { describe, expect, it } from 'vitest'
import { BROWSER_SCOPE } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { builtIn, seeded } from '../../integrations/tests/support.js'
import { tunnelsOnOf } from '../../integrations/third-party-tunnel-subsystem.js'
import { carrierOf, createFoundDiscovery, domainOfLoad } from '../found-discovery.js'
import type { FoundDiscoveryDeps, Leaving, StartedLoad } from '../found-discovery.js'
import { createFoundDomains } from '../tunnel-domains-service.js'
import { FoundDomainsStore } from '../tunnel-domains-store.js'
import { FRONT_ANSWER_HEADER } from '../front.js'
import { MAX_FOUND_DOMAINS } from '../../../protocols/found-domains.js'
import type { FoundCarrier } from '../../../protocols/found-domains.js'

const PROXY: FoundCarrier = { kind: 'socks5', address: '127.0.0.1:9050' }
const PRINCIPAL = 'integration:https://tunnel.example#carrier'
/** The tunnel key `nym` is an installed integration's like any other: a session on it is supplied by that integration, never by another tunnel's. */
const NYM_PRINCIPAL = 'integration:https://mixnet.example#mixnet'

const site = (url: string, extra: Partial<StartedLoad> = {}): StartedLoad => ({ url, resourceType: 'mainFrame', fromCache: false, headers: { 'content-type': ['text/html'] }, ...extra })

describe('the domain a page is found to be under', () => {
  it('is the top-level domain of the name a site answered, in the form the record keeps it', () => {
    expect(domainOfLoad(site('http://shop.tunnelled/'))).toBe('.tunnelled')
    expect(domainOfLoad(site('https://a.b.Tunnelled:8443/path?q=1'))).toBe('.tunnelled')
    expect(domainOfLoad(site('http://shop.tunnelled./'))).toBe('.tunnelled')
  })

  it('is none for an answer the front made itself, however the header is spelled, and for one the cache gave', () => {
    expect(domainOfLoad(site('http://shop.tunnelled/', { headers: { [FRONT_ANSWER_HEADER]: ['answer'] } }))).toBeUndefined()
    expect(domainOfLoad(site('http://shop.tunnelled/', { headers: { 'X-Orivon-Front': ['answer'] } }))).toBeUndefined()
    expect(domainOfLoad(site('http://shop.tunnelled/', { fromCache: true }))).toBeUndefined()
    expect(domainOfLoad(site('http://shop.tunnelled/', { headers: undefined }))).toBe('.tunnelled')
  })

  it('is none unless the answer is to the main frame of an http or https page', () => {
    for (const resourceType of ['subFrame', 'script', 'image', 'xhr', 'webSocket', 'other']) expect(domainOfLoad(site('http://shop.tunnelled/', { resourceType })), resourceType).toBeUndefined()
    for (const url of ['ftp://shop.tunnelled/', 'file:///shop.tunnelled/', 'orivon://shop.tunnelled/', 'ws://shop.tunnelled/', 'not a url', '']) expect(domainOfLoad(site(url)), url).toBeUndefined()
  })

  it('is none for a host with a single label and for an address, whichever way it is written', () => {
    for (const url of ['http://tunnelled/', 'http://localhost/', 'http://127.0.0.1/', 'http://127.0.0.1:8080/', 'http://[::1]/', 'http://[2001:db8::1]:80/', 'http://2130706433/', 'http://10.0.0.5./']) expect(domainOfLoad(site(url)), url).toBeUndefined()
  })
})

describe('who resolved a name', () => {
  it('is the proxy for a session on it and the integration that supplies the tunnel for one on any other, and nobody for a session that is stopped or follows the computer', () => {
    expect(carrierOf('socks5', PROXY, PRINCIPAL)).toEqual(PROXY)
    expect(carrierOf('integration', PROXY, PRINCIPAL)).toEqual({ kind: 'integration', principal: PRINCIPAL })
    expect(carrierOf('nym', PROXY, NYM_PRINCIPAL)).toEqual({ kind: 'integration', principal: NYM_PRINCIPAL })
    for (const via of ['held', undefined] as const) expect(carrierOf(via, PROXY, PRINCIPAL), String(via)).toBeUndefined()
  })

  it('is nobody while the proxy has no address or no tunnel integration is active', () => {
    expect(carrierOf('socks5', undefined, PRINCIPAL)).toBeUndefined()
    expect(carrierOf('integration', PROXY, undefined)).toBeUndefined()
  })
})

/** `following` is a session that follows the computer's setting, which the controller says leaves by no tunnel (`undefined`). */
function setup (via: Leaving | 'following' = 'socks5', options: { principal?: string | undefined, noService?: boolean } = {}) {
  const lines: string[] = []
  // A name resolver of the browser's own holds `.eth`, as its row says.
  const entries = seeded(builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] }))
  const registry = { entries: () => entries, onChange: () => () => {}, blockedFiles: () => [] as never, holdsUnreadable: () => false }
  const service = createFoundDomains({ store: new FoundDomainsStore(undefined), integrations: registry, log: (line) => lines.push(line) })
  service.followProxy({ get: () => '127.0.0.1:9050', onChange: () => () => {} })
  const target = {}
  const deps: FoundDiscoveryDeps = {
    service: () => options.noService === true ? undefined : service,
    tunnelOf: (asked) => asked === target && via !== 'following' ? via : undefined,
    tunnelPrincipal: (key) => 'principal' in options ? options.principal : key === 'nym' ? NYM_PRINCIPAL : PRINCIPAL,
    log: (line) => lines.push(line)
  }
  return { service, lines, target, discovery: createFoundDiscovery(deps), other: {} }
}

describe('finding a domain', () => {
  it('records the domain of a site that answered a tab on the proxy for the proxy, with one line', () => {
    const { service, lines, target, discovery } = setup()
    discovery.noticed(target, site('http://shop.tunnelled/'))
    expect(service.list()).toMatchObject([{ domain: '.tunnelled', carrier: PROXY, state: 'on' }])
    expect(lines).toEqual(['[route] .tunnelled is found to be resolved by the proxy'])
  })

  it('records a domain found through a tunnel integration for its principal, so the record keeps it while the registry holds it', () => {
    const { service, target, discovery } = setup('integration')
    discovery.noticed(target, site('http://shop.tunnelled/'))
    expect(service.list()).toMatchObject([{ domain: '.tunnelled', carrier: { kind: 'integration', principal: PRINCIPAL } }])
  })

  it('records a domain found through the tunnel keyed nym for that tunnel\'s own integration, as for any other', () => {
    const { service, target, discovery } = setup('nym')
    discovery.noticed(target, site('http://shop.tunnelled/'))
    expect(service.list()).toMatchObject([{ domain: '.tunnelled', carrier: { kind: 'integration', principal: NYM_PRINCIPAL } }])
  })

  it('records nothing for a session on no proxy, on a tunnel no integration supplies, held, or one the controller does not know', () => {
    for (const [via, options] of [['nym', { principal: undefined }], ['held', {}], ['following', {}]] as const) {
      const { service, target, discovery } = setup(via, options)
      discovery.noticed(target, site('http://shop.tunnelled/'))
      expect(service.list(), via).toEqual([])
    }
    const { service, discovery, other } = setup()
    discovery.noticed(other, site('http://shop.tunnelled/'))
    expect(service.list()).toEqual([])
  })

  it('records nothing for the answer the front made when the proxy could not carry the page, the one case where an http answer says nothing of the name', () => {
    const { service, lines, target, discovery } = setup()
    discovery.noticed(target, site('http://other.tunnelled2/', { headers: { [FRONT_ANSWER_HEADER]: ['answer'], 'content-type': ['text/html; charset=utf-8'] } }))
    expect(service.list()).toEqual([])
    expect(lines).toEqual([])
  })

  it('records nothing for a domain the root zone holds, a reserved name, or a name the front or an address would not make a domain', () => {
    const { service, target, discovery } = setup()
    for (const url of ['http://example.com/', 'http://shop.org/', 'http://router.local/', 'http://shop.alt/', 'http://shop.eth/', 'http://shop.us/', 'http://127.0.0.1/', 'http://tunnelled/']) discovery.noticed(target, site(url))
    expect(service.list()).toEqual([])
  })

  it('keeps the first record of a domain: a second page under it, or the same domain from another carrier, changes nothing and says nothing more', () => {
    const { service, lines, target, discovery } = setup()
    discovery.noticed(target, site('http://shop.tunnelled/'))
    discovery.noticed(target, site('http://other.tunnelled/'))
    expect(service.list()).toHaveLength(1)
    expect(lines).toHaveLength(1)
  })

  it('does nothing before the record has started', () => {
    const { target, discovery, lines } = setup('socks5', { noService: true })
    expect(() => { discovery.noticed(target, site('http://shop.tunnelled/')) }).not.toThrow()
    expect(lines).toEqual([])
  })

  it('records nothing for a tunnel integration session while none is active, and nothing for a proxy session while the proxy has no address', () => {
    const none = setup('integration', { principal: undefined })
    none.discovery.noticed(none.target, site('http://shop.tunnelled/'))
    expect(none.service.list()).toEqual([])
    const unset = setup()
    unset.service.followProxy({ get: () => '', onChange: () => () => {} })
    unset.discovery.noticed(unset.target, site('http://shop.tunnelled/'))
    expect(unset.service.list()).toEqual([])
  })

  it('says once that the record is full, and leaves it as it was', () => {
    const { service, lines, target, discovery } = setup()
    for (let index = 0; index < MAX_FOUND_DOMAINS; index += 1) discovery.noticed(target, site(`http://shop.tld${String.fromCharCode(97 + (index % 26))}${String.fromCharCode(97 + Math.floor(index / 26))}/`))
    expect(service.list()).toHaveLength(MAX_FOUND_DOMAINS)
    lines.length = 0
    discovery.noticed(target, site('http://shop.onemore/'))
    discovery.noticed(target, site('http://shop.another/'))
    expect(service.list()).toHaveLength(MAX_FOUND_DOMAINS)
    expect(lines).toEqual(['[route] a domain the proxy resolves was not recorded: the record of found domains is full'])
  })
})

describe('finding a domain through the tunnel integration the registry holds as active', () => {
  const row = { id: 'https://tunnel.example#carrier', principal: PRINCIPAL, type: 'tunnel', key: BROWSER_SCOPE, builtIn: false, name: 'Carrier', scope: 'browser', state: 'on', order: 0 } as unknown as IntegrationEntry

  it('records the principal the registry knows, and keeps the record when the registry changes without removing the integration', () => {
    let entries: readonly IntegrationEntry[] = [row]
    const listeners = new Set<() => void>()
    const registry = {
      entries: () => entries,
      onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      blockedFiles: () => [] as never,
      holdsUnreadable: () => false
    }
    const service = createFoundDomains({ store: new FoundDomainsStore(undefined), integrations: registry, log: () => {} })
    const target = {}
    const discovery = createFoundDiscovery({ service: () => service, tunnelOf: () => 'integration', tunnelPrincipal: () => tunnelsOnOf(registry)[0]?.principal })

    discovery.noticed(target, site('http://shop.tunnelled/'))
    expect(service.list()).toMatchObject([{ domain: '.tunnelled', carrier: { kind: 'integration', principal: PRINCIPAL } }])
    for (const listener of [...listeners]) listener()
    expect(service.list().map((entry) => entry.domain), 'the registry still holds the tunnel').toEqual(['.tunnelled'])

    entries = []
    for (const listener of [...listeners]) listener()
    expect(service.list(), 'the integration was removed, and its domains went with it').toEqual([])
  })
})
