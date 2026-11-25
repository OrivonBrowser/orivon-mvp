// The road of a read from the fence to the request, over the page reader's own loop (`readPage`): which road each read takes, what is looked up and by whom,
// what is pinned, and what is sent. The relay's lookup and the endpoint are fakes that write down what they were asked.
import { describe, expect, it } from 'vitest'
import type { PinnedEndpoint } from '../../../route/name-relay/pinned-endpoint.js'
import { RelayRefusal } from '../../../route/name-relay/relay-failures.js'
import type { RelayHostLookup } from '../../../route/name-relay/relay-lookup.js'
import { createConnectLedger } from '../../../route/public-read/connection-watch.js'
import { createPinnedRoad } from '../../../route/public-read/pinned-road.js'
import { readPage } from '../read-page.js'
import type { PageFailure } from '../read-page.js'
import { createReadRoute } from '../../../route/public-read/read-route.js'
import type { ReadRouteDeps } from '../../../route/public-read/read-route.js'

const never = new AbortController().signal
const A = '93.184.216.34'
const B = '93.184.216.35'
const PRIVATE = '192.168.1.5'
const PAGE = 'https://pages.example/article'
const INSIDE_PROXY = 'PROXY 127.0.0.1:3128'

type Names = Record<string, readonly string[] | Error | (() => readonly string[])>

interface World {
  readonly route: ReturnType<typeof createReadRoute>
  /** What the relay was asked, as `host url`. */
  readonly relayed: string[]
  /** What this computer's resolver was asked. */
  readonly resolved: string[]
  /** The requests the endpoint's session made, and the ordinary road's. */
  readonly pinnedSent: string[]
  readonly ordinarySent: string[]
  readonly pins: Array<[string, number, string]>
  readonly proxyAsked: string[]
  /** Whether the relay runs now. */
  relay: boolean
  routeKind: 'ordinary' | 'tunnel' | 'direct'
  /** The answer the session gives for the proxy of an address. */
  proxy: string | undefined
  open: boolean
}

function world (names: Names, pages: Record<string, { status?: number, location?: string } | undefined> = {}): World {
  const state = { relay: true, routeKind: 'ordinary' as World['routeKind'], proxy: undefined as string | undefined, open: false }
  const relayed: string[] = []
  const resolved: string[] = []
  const pinnedSent: string[] = []
  const ordinarySent: string[] = []
  const pins: Array<[string, number, string]> = []
  const proxyAsked: string[] = []
  const answer = (url: string): Response => {
    const page = pages[url]
    return new Response(page?.location === undefined ? 'the page' : null, { status: page?.status ?? 200, headers: page?.location === undefined ? { 'content-type': 'text/plain' } : { location: page.location } })
  }
  const lookup: RelayHostLookup = async (host, url) => {
    relayed.push(`${host} ${url}`)
    const found = names[host]
    if (found === undefined) throw new RelayRefusal('not-found')
    if (found instanceof Error) throw found
    return typeof found === 'function' ? found() : found
  }
  const endpoint = {
    pin: (host: string, port: number, address: string) => { pins.push([host, port, address]) },
    onConnected: () => () => {}
  } as unknown as PinnedEndpoint
  const ledger = createConnectLedger({ waitMs: 15 })
  const deps: ReadRouteDeps = {
    routeOf: () => state.routeKind,
    sendBy: () => async (url) => { ordinarySent.push(url); ledger.reached(url, A); return answer(url) },
    proxyAnswerFor: async (_origin, url) => { proxyAsked.push(url); return state.proxy },
    resolveHost: async (name) => { resolved.push(name); const found = names[name]; if (found === undefined || found instanceof Error) throw new Error('no answer'); return typeof found === 'function' ? found() : found },
    judgeProxyWith: async () => [A],
    ledger,
    openRoad: () => state.open,
    pinned: createPinnedRoad({
      lookup: () => state.relay ? lookup : undefined,
      endpoint: () => state.relay ? Promise.resolve(endpoint) : undefined,
      through: async () => async (url): Promise<Response> => { pinnedSent.push(url); return answer(url) }
    })
  }
  const built = { route: createReadRoute(deps), relayed, resolved, pinnedSent, ordinarySent, pins, proxyAsked }
  return Object.defineProperties(built, {
    relay: { get: () => state.relay, set: (value: boolean) => { state.relay = value } },
    routeKind: { get: () => state.routeKind, set: (value: World['routeKind']) => { state.routeKind = value } },
    proxy: { get: () => state.proxy, set: (value: string | undefined) => { state.proxy = value } },
    open: { get: () => state.open, set: (value: boolean) => { state.open = value } }
  }) as World
}

/** The read of `url`, the way the provider makes it, and the road the route says it took. */
async function read (web: World, url: string): Promise<{ page?: Awaited<ReturnType<typeof readPage>>, failure?: PageFailure, road: string | undefined }> {
  const route = web.route(undefined)
  try {
    const page = await readPage(url, { ...route, allowed: async () => true }, never)
    return { page, road: route.road() }
  } catch (error) {
    return { failure: error as PageFailure, road: route.road() }
  }
}

describe('while the name relay runs and the request does not leave by a tunnel', () => {
  it('reads through the pinned road even when the session\'s proxy is on this computer: the name is looked up by the relay, judged, pinned, and read there', async () => {
    const web = world({ 'pages.example': [A, B] })
    web.proxy = INSIDE_PROXY
    const { page, road } = await read(web, PAGE)
    expect(page?.answer).toMatchObject({ status: 200, text: 'the page' })
    expect(road).toBe('pinned')
    expect(web.relayed, 'the relay looked the name up, once, as a website').toEqual(['pages.example https://pages.example/'])
    expect(web.resolved, 'this computer looked up nothing').toEqual([])
    expect(web.pins).toEqual([['pages.example', 443, A]])
    expect(web.pinnedSent).toEqual([PAGE])
    expect(web.ordinarySent, 'the ordinary road made no request').toEqual([])
    expect(web.proxyAsked, 'the session\'s proxy is not asked about').toEqual([])
  })

  it('asks the relay about the address as http when the read is over http, and pins the name for its own port', async () => {
    const web = world({ 'pages.example': [A] })
    const route = web.route(undefined, 'http')
    expect(await route.fence.resolveHost('pages.example')).toEqual([A])
    expect(web.relayed).toEqual(['pages.example http://pages.example/'])
    expect((await route.send('http://pages.example/article')).status).toBe(200)
    expect(web.pins).toEqual([['pages.example', 80, A]])
  })

  it('takes the pinned road for a request that leaves by the direct session as well as for the ordinary one', async () => {
    for (const kind of ['ordinary', 'direct'] as const) {
      const web = world({ 'pages.example': [A] })
      web.routeKind = kind
      expect((await read(web, PAGE)).road, kind).toBe('pinned')
    }
  })

  it('refuses a name with an address that is not public, however many are, before it pins or sends anything', async () => {
    for (const answers of [[A, PRIVATE], [PRIVATE], ['127.0.0.1'], []]) {
      const web = world({ 'pages.example': answers })
      const { failure, road } = await read(web, PAGE)
      expect(failure, answers.join()).toMatchObject({ code: 'unavailable', outcome: 'inside' })
      expect(web.pins).toEqual([])
      expect(web.pinnedSent).toEqual([])
      expect(road, 'no request was made').toBeUndefined()
    }
  })

  it('refuses a name the relay could not look up or refuses to, as one that did not resolve', async () => {
    const web = world({ 'pages.example': new RelayRefusal('no-answer') })
    const { failure } = await read(web, PAGE)
    expect(failure).toMatchObject({ code: 'unavailable', outcome: 'unresolved' })
    expect(web.pinnedSent).toEqual([])
    expect(web.resolved, 'and this computer is not asked in its place').toEqual([])
  })

  it('looks up, judges and pins every hop of a read, and a redirect to a name that leads inside is refused before it is followed', async () => {
    const web = world({ 'pages.example': [A], 'two.example': [B], 'inside.example': [PRIVATE] }, {
      [PAGE]: { status: 302, location: 'https://two.example/landed' },
      'https://two.example/landed': { status: 302, location: 'https://inside.example/secret' }
    })
    const { failure } = await read(web, PAGE)
    expect(failure).toMatchObject({ code: 'unavailable', outcome: 'inside', origin: 'https://inside.example' })
    expect(web.relayed).toEqual(['pages.example https://pages.example/', 'two.example https://two.example/', 'inside.example https://inside.example/'])
    expect(web.pins, 'each hop that was sent was pinned to its own lookup, and the one that led inside was not').toEqual([['pages.example', 443, A], ['two.example', 443, B]])
    expect(web.pinnedSent).toEqual([PAGE, 'https://two.example/landed'])
  })

  it('reads the page a redirect leads to at the address of that hop\'s own lookup', async () => {
    const web = world({ 'pages.example': [A], 'two.example': [B] }, { [PAGE]: { status: 301, location: 'https://two.example/landed' } })
    const { page } = await read(web, PAGE)
    expect(page?.answer.url).toBe('https://two.example/landed')
    expect(web.pins).toEqual([['pages.example', 443, A], ['two.example', 443, B]])
  })

  it('keeps the addresses of each read to itself when two are made at once', async () => {
    const web = world({ 'pages.example': [A], 'other.example': [B] })
    const [one, two] = await Promise.all([read(web, PAGE), read(web, 'https://other.example/x')])
    expect([one.road, two.road]).toEqual(['pinned', 'pinned'])
    expect(web.pins.sort()).toEqual([['other.example', 443, B], ['pages.example', 443, A]])
  })

  it('refuses a name this computer\'s resolver judged when the relay began only after it, as no address was judged for it', async () => {
    const web = world({ 'pages.example': [A] })
    web.relay = false
    const route = web.route(undefined)
    const host = { ...route, allowed: async () => true, fence: { ...route.fence, resolveHost: async (name: string) => { const found = await route.fence.resolveHost(name); web.relay = true; return found } } }
    const failure = await readPage(PAGE, host, never).catch((error: unknown) => error as PageFailure)
    expect(failure).toMatchObject({ code: 'unavailable', outcome: 'unresolved' })
    expect(web.pinnedSent).toEqual([])
    expect(web.ordinarySent, 'and it did not leave by the ordinary road for lack of an address to pin').toEqual([])
  })
})

describe('through a tunnel', () => {
  it('stays unjudged, whether or not the relay runs: the far end resolves the name, so nothing is looked up, pinned or asked about', async () => {
    for (const relay of [true, false]) {
      const web = world({ 'pages.example': [A] })
      web.relay = relay
      web.routeKind = 'tunnel'
      web.proxy = INSIDE_PROXY
      const { page, road } = await read(web, PAGE)
      expect(page?.answer.status, String(relay)).toBe(200)
      expect(road).toBe('unjudged')
      expect(web.relayed).toEqual([])
      expect(web.resolved).toEqual([])
      expect(web.pins).toEqual([])
      expect(web.ordinarySent).toEqual([PAGE])
      expect(web.proxyAsked).toEqual([])
    }
  })
})

describe('while the name relay does not run', () => {
  it('refuses a read whose session names a proxy on this computer or a local network, before any request, as it always did', async () => {
    for (const proxy of [INSIDE_PROXY, 'PROXY 192.168.1.5:3128', 'SOCKS5 [::1]:1080']) {
      const web = world({ 'pages.example': [A] })
      web.relay = false
      web.proxy = proxy
      const { failure, road } = await read(web, PAGE)
      expect(failure, proxy).toMatchObject({ code: 'unavailable', outcome: 'proxy', origin: 'https://pages.example' })
      expect(road).toBe('inside-proxy')
      expect(web.ordinarySent).toEqual([])
      expect(web.pinnedSent).toEqual([])
      expect(web.proxyAsked).toEqual([PAGE])
    }
  })

  it('lets the open road of a test build through for such a proxy, and the request is judged by nothing', async () => {
    const web = world({ 'pages.example': [A] })
    web.relay = false
    web.proxy = INSIDE_PROXY
    web.open = true
    const { page, road } = await read(web, PAGE)
    expect(page?.answer.status).toBe(200)
    expect(road).toBe('unjudged')
    expect(web.ordinarySent).toEqual([PAGE])
  })

  it('reads by the server\'s own road for no proxy, looking the name up on this computer and judging the address the response came from', async () => {
    const web = world({ 'pages.example': [A] })
    web.relay = false
    web.proxy = 'DIRECT'
    const { page, road } = await read(web, PAGE)
    expect(page?.answer.status).toBe(200)
    expect(road).toBe('server')
    expect(web.resolved).toEqual(['pages.example'])
    expect(web.relayed).toEqual([])
    expect(web.ordinarySent).toEqual([PAGE])
    expect(web.pins).toEqual([])
  })

  it('reads through a proxy on a public host as it did: the request is the ordinary road\'s', async () => {
    const web = world({ 'pages.example': [A] })
    web.relay = false
    web.proxy = 'PROXY proxy.example.net:8080'
    expect((await read(web, PAGE)).road).toBe('proxied')
    expect(web.ordinarySent).toEqual([PAGE])
  })
})

describe('what the route says of a read', () => {
  it('has no road for a read that sent no request, and the road of the last request for one that did', async () => {
    const web = world({ 'pages.example': [A], 'two.example': [B] }, { [PAGE]: { status: 302, location: 'https://two.example/landed' } })
    const none = web.route(undefined)
    expect(none.road()).toBeUndefined()
    const { road } = await read(web, 'http://pages.example/not-https')
    expect(road).toBeUndefined()
    expect((await read(web, PAGE)).road).toBe('pinned')
    web.relay = false
    web.proxy = 'DIRECT'
    expect((await read(web, 'https://two.example/landed')).road).toBe('server')
  })
})
