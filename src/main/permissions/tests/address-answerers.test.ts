import { describe, expect, it } from 'vitest'
import { addressAnswerersFor, addressAnswerersOf } from '../address-answerers.js'
import type { AddressAnswererDeps } from '../address-answerers.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { DecisionRoute } from '../../../protocols/name-router.js'

const ROW = 'https://resolver.example#names'
const OTHER = 'https://other.example#names'

function deps (over: Partial<AddressAnswererDeps> = {}): { deps: AddressAnswererDeps, asked: { host: string, route: DecisionRoute }[] } {
  const asked: { host: string, route: DecisionRoute }[] = []
  return {
    asked,
    deps: {
      answeredBy: (host, route) => { asked.push({ host, route }); return [ROW] },
      entries: () => [{ id: ROW, name: 'Web2 names' }, { id: OTHER, name: 'Other names' }],
      askRouteOf: () => ({ route: undefined }),
      profileFor: () => undefined,
      isApp: () => false,
      choiceOfContents: () => undefined,
      ...over
    }
  }
}

describe('addressAnswerersOf', () => {
  it('names each row that answered the host, by the name the person reads it under', () => {
    const { deps: d } = deps({ answeredBy: () => [ROW, OTHER] })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([{ row: ROW, name: 'Web2 names' }, { row: OTHER, name: 'Other names' }])
  })

  it('asks the router for the host alone, on the host\'s own road when the page has no tunnel', () => {
    const { deps: d, asked } = deps()
    addressAnswerersOf(d)('https://www.example-web2.test:8443')
    expect(asked).toEqual([{ host: 'www.example-web2.test', route: undefined }])
  })

  it('asks on the route of the front that carries the website', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => ({ route: 'nym' }) })
    addressAnswerersOf(d)('https://www.example-web2.test')
    expect(asked).toEqual([{ host: 'www.example-web2.test', route: 'nym' }])
  })

  it('asks on the tunnel the tab chose over the website\'s own', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => ({ route: 'nym' }), profileFor: () => 'nym', choiceOfContents: (id) => id === 7 ? 'socks5' : undefined })
    addressAnswerersOf(d)('https://www.example-web2.test', 7)
    expect(asked).toEqual([{ host: 'www.example-web2.test', route: 'socks5' }])
  })

  it('names nothing for a tab that chose to go direct: the direct profile decides no host', () => {
    const { deps: d, asked } = deps({ choiceOfContents: () => 'direct' })
    expect(addressAnswerersOf(d)('https://www.example-web2.test', 7)).toEqual([])
    expect(asked).toEqual([])
  })

  it('names nothing for a page whose front decides no host', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => undefined })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([])
    expect(asked).toEqual([])
  })

  it('asks on the host\'s own road for a tab whose choice leaves the website no profile', () => {
    const { deps: d, asked } = deps({ askRouteOf: () => ({ route: 'nym' }), choiceOfContents: () => 'socks5' })
    addressAnswerersOf(d)('http://127.0.0.1:8080', 3)
    expect(asked).toEqual([{ host: '127.0.0.1', route: undefined }])
  })

  it('names nothing for an installed app, whose front carries no host on the integration path', () => {
    const { deps: d, asked } = deps({ isApp: () => true })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([])
    expect(asked).toEqual([])
  })

  it('names nothing for an origin that is no web host', () => {
    const { deps: d, asked } = deps()
    for (const origin of ['orivon://settings', 'file://', 'not a url', 'ipfs://bafy']) expect(addressAnswerersOf(d)(origin)).toEqual([])
    expect(asked).toEqual([])
  })

  it('falls back to the row id for an answerer the registry no longer holds', () => {
    const { deps: d } = deps({ entries: () => [] })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([{ row: ROW, name: ROW }])
  })

  it('names nothing when the router holds no address answer for the host', () => {
    const { deps: d } = deps({ answeredBy: () => [] })
    expect(addressAnswerersOf(d)('https://www.example-web2.test')).toEqual([])
  })
})

describe('addressAnswerersFor, over the browser\'s router and routes', () => {
  const HOST = 'www.example-web2.test'
  const hub = (routed: boolean): { isRouted: (origin: string) => boolean, askRouteOf: () => undefined, profileFor: () => undefined, isApp: () => boolean } =>
    ({ isRouted: () => routed, askRouteOf: () => undefined, profileFor: () => undefined, isApp: () => false })
  const ctx = (routed: boolean, entries: Array<{ id: string, name: string }>): Parameters<typeof addressAnswerersFor>[0] =>
    ({ integrations: { entries: () => entries }, routes: { hub: hub(routed) } }) as unknown as Parameters<typeof addressAnswerersFor>[0]

  it('names the rows the name front answered with an address for a website on no tunnel, which the front of the sessions that follow the system carries', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: ROW, state: 'on' }, { kind: 'engine', id: 'chromium', state: 'on' }] }])
    try {
      NAME_ROUTER.record(HOST, 'address', undefined)
      expect(addressAnswerersFor(ctx(false, [{ id: ROW, name: 'Web2 names' }]))(`https://${HOST}`)).toEqual([{ row: ROW, name: 'Web2 names' }])
      expect(addressAnswerersFor(ctx(false, [{ id: ROW, name: 'Web2 names' }]))('https://www.other-web2.test')).toEqual([])
    } finally {
      NAME_ROUTER.setGroups([])
    }
  })
})
