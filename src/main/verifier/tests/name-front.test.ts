// The name front with real sockets: a fake verifier listener, a fake proxy the system names, and a resolver that fails the test when it is
// asked. A name of the engine reaches the proxy as `CONNECT name:443`, never DNS; an address the chain gave reaches it by address; content
// never leaves this computer.

import dns from 'node:dns'
import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { TunnelKind } from '../../route/route-state.js'
import { frontReadings } from '../../route/integration-counts.js'
import { createFrontCounts } from '../../route/integration-counts.js'
import { closeAll, keep, readBytes, startConnectProxy, startEcho } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { startNameFront } from '../name-front.js'
import type { NameFront } from '../name-front.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const PUBLIC = '93.184.216.34'
const fronts: NameFront[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const front of fronts.splice(0)) await front.close()
  await closeAll()
})

interface Rig {
  readonly front: NameFront
  readonly router: NameRouter
  readonly asked: string[]
  /** The URLs put to the question for an address, and to the one for a name of the engine. */
  readonly askedOn: Array<TunnelKind | undefined>
  readonly systemAsked: string[]
  readonly engineAsked: string[]
  readonly directAsked: string[]
}

/** `answer` is what the system says for every URL, or a function of the URL when the answer depends on what is asked about. */
async function rig (options: { outcome: NameOutcome, answer: string | ((url: string) => string), verifier?: number, direct?: readonly string[] }): Promise<Rig> {
  const router = new NameRouter()
  router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
  const asked: string[] = []
  const askedOn: Array<TunnelKind | undefined> = []
  const systemAsked: string[] = []
  const engineAsked: string[] = []
  const directAsked: string[] = []
  const answerFor = (url: string): string => typeof options.answer === 'function' ? options.answer(url) : options.answer
  const front = await startNameFront({
    shared: {
      router,
      askOutcome: async (host, route) => { asked.push(host); askedOn.push(route); return options.outcome },
      verifierPort: (port) => port === 443 ? options.verifier : undefined
    },
    systemAnswer: async (url) => { systemAsked.push(url); return answerFor(url) },
    engineAnswer: async (url) => { engineAsked.push(url); return answerFor(url) },
    lookupDirect: async (host) => { directAsked.push(host); return options.direct ?? [] },
    counts: createFrontCounts('name')
  })
  fronts.push(front)
  return { front, router, asked, askedOn, systemAsked, engineAsked, directAsked }
}

/** Writes `ping` to a tunnelled socket and reads the same four bytes back from whatever echoes at the far end. */
async function echoed (socket: Socket): Promise<string> {
  const back = readBytes(socket, 4)
  socket.write('ping')
  return await back
}

/** A CONNECT through the front: the status line, and the socket once it is tunnelled. */
async function connectThrough (front: NameFront, target: string, secret: string | null = front.secret): Promise<{ status: string, socket: Socket }> {
  const socket = keep(netConnect({ host: '127.0.0.1', port: front.port }))
  await new Promise<void>((resolve) => { socket.once('connect', resolve) })
  const authorization = secret === null ? '' : `Proxy-Authorization: Basic ${Buffer.from(`${front.username}:${secret}`).toString('base64')}\r\n`
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n${authorization}\r\n`)
  const head = await new Promise<string>((resolve) => {
    let text = ''
    const onData = (chunk: Buffer): void => {
      text += chunk.toString()
      if (text.includes('\r\n\r\n')) { socket.off('data', onData); resolve(text) }
    }
    socket.on('data', onData)
    socket.once('close', () => { resolve(text) })
  })
  return { status: head.split('\r\n')[0] ?? '', socket }
}

const watchDns = () => vi.spyOn(dns, 'lookup')
const askedAbout = (spy: ReturnType<typeof watchDns>): string[] => spy.mock.calls.map(([host]) => String(host))

describe('the observer of DNS used below', () => {
  it('hears a name that a socket is opened to, so that its silence in the other tests means something', async () => {
    const echo = await startEcho()
    const spy = watchDns()
    keep(netConnect({ host: 'localhost', port: echo.port }))
    await vi.waitFor(() => { expect(askedAbout(spy)).toContain('localhost') })
  })
})

describe('the route the name front asks the chain on', () => {
  it('is none: the sessions that follow the computer are on no tunnel profile, and the decision is recorded for the host\'s own road', async () => {
    const verifier = await startEcho()
    const { front, askedOn, router } = await rig({ outcome: { kind: 'content' }, answer: 'DIRECT', verifier: verifier.port })
    await connectThrough(front, 'shop.orv:443')
    expect(askedOn).toEqual([undefined])
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
    expect(router.decisionOf('shop.orv', 'nym')).toBeUndefined()
  })
})

describe('a name the chain answers with content', () => {
  it('is spliced to the verifier\'s listener, and nothing is asked of the system, the proxy or DNS', async () => {
    const verifier = await startEcho()
    const proxy = await startConnectProxy({ byName: true })
    const spy = watchDns()
    const { front, systemAsked, directAsked, router } = await rig({ outcome: { kind: 'content' }, answer: `PROXY 127.0.0.1:${String(proxy.port)}`, verifier: verifier.port })

    const { status, socket } = await connectThrough(front, 'shop.orv:443')

    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect({ proxied: proxy.seen, systemAsked, directAsked }).toEqual({ proxied: [], systemAsked: [], directAsked: [] })
    expect(askedAbout(spy)).not.toContain('shop.orv')
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
  })

  it('serves the page that says why when the chain stopped, as it does for content', async () => {
    const verifier = await startEcho()
    const { front, router } = await rig({ outcome: { kind: 'stop', reason: 'not-found' }, answer: 'DIRECT', verifier: verifier.port })
    const { socket } = await connectThrough(front, 'shop.orv:443')
    expect(await echoed(socket)).toBe('ping')
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
  })
})

describe('a name the chain sends to the engine', () => {
  it('goes to the proxy the system names as CONNECT name:443, and is never looked up here', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { 'shop.orv:443': echo.port } })
    const spy = watchDns()
    const { front, router, directAsked, systemAsked, engineAsked } = await rig({ outcome: { kind: 'engine' }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })

    const { status, socket } = await connectThrough(front, 'shop.orv:443')

    expect(status).toBe('HTTP/1.1 200 Connection Established')
    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen.map(({ requestLine }) => requestLine)).toEqual(['CONNECT shop.orv:443 HTTP/1.1'])
    expect(directAsked, 'no lookup of this computer\'s resolver for a name the proxy carries').toEqual([])
    expect(askedAbout(spy)).not.toContain('shop.orv')
    expect({ engineAsked, systemAsked }, 'the engine asks the computer\'s setting about the name, and no other question is put').toEqual({ engineAsked: ['https://shop.orv/'], systemAsked: [] })
    expect(router.decisionOf('shop.orv', undefined)).toBe('engine')
  })

  it('goes straight when the system says DIRECT, through this computer\'s own resolver, and is the verifier\'s to word when that resolver finds no such name', async () => {
    const echo = await startEcho()
    const spy = watchDns()
    const { front, directAsked, router } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', direct: [], verifier: echo.port })
    const { status } = await connectThrough(front, 'shop.orv:443')
    expect(status, 'the verifier\'s own listener answers a name no lookup found').toBe('HTTP/1.1 200 Connection Established')
    expect(directAsked).toEqual(['shop.orv'])
    expect(askedAbout(spy)).not.toContain('shop.orv')
    expect(router.decisionOf('shop.orv', undefined)).toBe('content')
  })

  it('goes straight to no address a name may not reach, and a name that resolves only to such addresses is refused, never worded as a name that does not exist', async () => {
    const echo = await startEcho()
    const { front, directAsked, router } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', direct: ['127.0.0.1', '10.0.0.5', '169.254.169.254'], verifier: echo.port })
    const { status } = await connectThrough(front, 'shop.orv:443')
    expect(status).toBe('HTTP/1.1 403 Forbidden')
    expect(directAsked).toEqual(['shop.orv'])
    expect(echo.connections(), 'the verifier\'s listener is not asked').toBe(0)
    expect(router.decisionOf('shop.orv', undefined)).toBeUndefined()
  })

  it('is refused where the verifier listens for no port, since a name no lookup found is its to word and nothing else may answer it', async () => {
    const { front } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT', direct: [] })
    expect((await connectThrough(front, 'shop.orv:443')).status).toBe('HTTP/1.1 403 Forbidden')
  })

  it('is asked of the computer\'s setting about the name, and never about an address, whatever the setting says of addresses', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { 'shop.orv:443': echo.port } })
    const { front, engineAsked } = await rig({ outcome: { kind: 'engine' }, answer: (url) => url.includes('shop.orv') ? `PROXY 127.0.0.1:${String(proxy.port)}` : 'DIRECT' })
    expect((await connectThrough(front, 'shop.orv:443')).status).toBe('HTTP/1.1 200 Connection Established')
    expect(engineAsked).toEqual(['https://shop.orv/'])
    expect(proxy.seen.map(({ requestLine }) => requestLine)).toEqual(['CONNECT shop.orv:443 HTTP/1.1'])
  })

  it('is refused, and nothing is sent anywhere, when the system\'s answer cannot be read', async () => {
    const proxy = await startConnectProxy({ byName: true })
    const { front, directAsked } = await rig({ outcome: { kind: 'engine' }, answer: 'garbage here' })
    expect((await connectThrough(front, 'shop.orv:443')).status).toMatch(/^HTTP\/1\.1 502 /)
    expect({ proxied: proxy.seen, directAsked }).toEqual({ proxied: [], directAsked: [] })
  })
})

describe('a name the chain answers with addresses', () => {
  // The proxy the computer names for the address is the one that carries the connection: a script that sends the name direct and every address
  // to a proxy is a setting the person made for addresses, and the name is not what the connection is for.
  it('asks the computer\'s setting about the address, so a proxy that applies to addresses carries it and no script sees the name', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PUBLIC}:443`]: echo.port } })
    const { front, systemAsked, engineAsked } = await rig({ outcome: { kind: 'address', addresses: [PUBLIC] }, answer: (url) => url.includes('shop.orv') ? 'DIRECT' : `PROXY 127.0.0.1:${String(proxy.port)}` })
    const { socket } = await connectThrough(front, 'shop.orv:443')
    expect(await echoed(socket)).toBe('ping')
    expect({ systemAsked, engineAsked }).toEqual({ systemAsked: [`https://${PUBLIC}/`], engineAsked: [] })
    expect(proxy.seen.map(({ requestLine }) => requestLine)).toEqual([`CONNECT ${PUBLIC}:443 HTTP/1.1`])
  })

  it('is dialled through the proxy by address, never by name', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PUBLIC}:443`]: echo.port } })
    const spy = watchDns()
    const { front, router } = await rig({ outcome: { kind: 'address', addresses: [PUBLIC] }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })

    const { socket } = await connectThrough(front, 'shop.orv:443')

    expect(await echoed(socket)).toBe('ping')
    expect(proxy.seen.map(({ requestLine }) => requestLine)).toEqual([`CONNECT ${PUBLIC}:443 HTTP/1.1`])
    expect(askedAbout(spy)).not.toContain('shop.orv')
    expect(router.decisionOf('shop.orv', undefined)).toBe('address')
  })

  it('refuses 403 and sends nothing when every address is on this computer or its network', async () => {
    const proxy = await startConnectProxy({ byName: true })
    const { front } = await rig({ outcome: { kind: 'address', addresses: ['127.0.0.1', '192.168.1.1', '10.0.0.5', 'fe80::1'] }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    expect((await connectThrough(front, 'shop.orv:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(proxy.seen).toEqual([])
  })
})

describe('what the front will not carry', () => {
  it('refuses a name that is not on the integration path, and asks nobody about it', async () => {
    const proxy = await startConnectProxy({ byName: true })
    const { front, asked, systemAsked } = await rig({ outcome: { kind: 'engine' }, answer: `PROXY 127.0.0.1:${String(proxy.port)}` })
    expect((await connectThrough(front, 'plain.example:443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect({ asked, systemAsked, proxied: proxy.seen }).toEqual({ asked: [], systemAsked: [], proxied: [] })
  })

  it('answers 407 to a caller without the secret and asks the chain nothing', async () => {
    const { front, asked } = await rig({ outcome: { kind: 'content' }, answer: 'DIRECT' })
    expect((await connectThrough(front, 'shop.orv:443', null)).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect((await connectThrough(front, 'shop.orv:443', 'wrong')).status).toBe('HTTP/1.1 407 Proxy Authentication Required')
    expect(asked).toEqual([])
  })

  it('refuses a port that is neither 443 nor 80', async () => {
    const { front, asked } = await rig({ outcome: { kind: 'engine' }, answer: 'DIRECT' })
    expect((await connectThrough(front, 'shop.orv:8443')).status).toBe('HTTP/1.1 403 Forbidden')
    expect(asked).toEqual([])
  })

  it('refuses a name the chain could not be asked about, and dials nothing', async () => {
    const proxy = await startConnectProxy({ byName: true })
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const front = await startNameFront({
      shared: { router, askOutcome: async () => { throw new Error('the host is not there') }, verifierPort: () => undefined },
      systemAnswer: async () => `PROXY 127.0.0.1:${String(proxy.port)}`,
      engineAnswer: async () => `PROXY 127.0.0.1:${String(proxy.port)}`,
      lookupDirect: async () => [],
      counts: createFrontCounts('name')
    })
    fronts.push(front)
    expect((await connectThrough(front, 'shop.orv:443')).status).toBe('HTTP/1.1 503 Service Unavailable')
    expect(proxy.seen).toEqual([])
  })
})

describe('the credentials the controller answers a challenge with', () => {
  it('belong to this front\'s port on loopback and to no other caller', async () => {
    const { front } = await rig({ outcome: { kind: 'content' }, answer: 'DIRECT' })
    const mine = { isProxy: true, host: '127.0.0.1', port: front.port }
    expect(front.credentials(mine)).toEqual({ username: front.username, password: front.secret })
    expect(front.credentials({ ...mine, port: front.port + 1 })).toBeUndefined()
    expect(front.credentials({ ...mine, host: 'proxy.example' })).toBeUndefined()
    expect(front.credentials({ ...mine, isProxy: false })).toBeUndefined()
  })

  it('is told to a report as counts per outcome and the last reason a host was refused, never a host', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ byName: true, targets: { 'shop.orv:443': echo.port } })
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const counts = createFrontCounts('name')
    const front = await startNameFront({
      shared: { router, askOutcome: async () => ({ kind: 'engine' }), verifierPort: () => undefined },
      systemAnswer: async () => `PROXY 127.0.0.1:${String(proxy.port)}`,
      engineAnswer: async () => `PROXY 127.0.0.1:${String(proxy.port)}`,
      lookupDirect: async () => [],
      counts
    })
    fronts.push(front)
    await connectThrough(front, 'shop.orv:443')
    await connectThrough(front, 'plain.example:443')
    expect(counts.reading()).toEqual({ label: 'name', content: 0, address: 0, engine: 1, refused: 1, lastRefusal: 'not-integration' })
    expect(JSON.stringify(counts.reading())).not.toMatch(/shop|plain/)
    expect(frontReadings()).toEqual([])
  })
})
