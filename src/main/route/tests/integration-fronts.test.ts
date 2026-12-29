// The fronts assembled for the route subsystem: the name front listens once started and is answered for its own port, the three fronts
// show up in a report with counts of their own, and the verifier's port is the one asked for https and none for plain http.

import { Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { setNameFrontsReader } from '../../diagnostics/name-router-hook.js'
import { setNameOutcomeAsker } from '../../verifier/name-outcome-asker.js'
import { MAX_ASKS_PER_APP, MAX_ASKS_PER_FRONT } from '../ask-limit.js'
import { frontReadings } from '../integration-counts.js'
import { NAME_BUSY } from '../integration-opener.js'
import { createIntegrationFronts, REACH_PROXY_APPLIES, START_RETRY_MAX_MS, START_RETRY_MS } from '../integration-fronts.js'
import type { NameFront } from '../../verifier/name-front.js'
import type { TunnelKind } from '../route-state.js'
import type { IntegrationFronts } from '../integration-fronts.js'

/** The origin of an app whose reach a test opens. */
const APP = 'https://app.example'

const made: IntegrationFronts[] = []
afterEach(async () => {
  vi.useRealTimers()
  for (const fronts of made.splice(0)) await fronts.dispose()
  setNameOutcomeAsker(undefined)
  setNameFrontsReader(() => [])
  NAME_ROUTER.setGroups([])
})

function build (extra: Partial<Parameters<typeof createIntegrationFronts>[0]> = {}): IntegrationFronts {
  const fronts = createIntegrationFronts({ systemAnswer: async () => 'DIRECT', engineAnswer: async () => 'DIRECT', lookupDirect: async () => [], verifierPort: () => 1, ...extra })
  made.push(fronts)
  return fronts
}

describe('the name front of the route subsystem', () => {
  it('answers no challenge before it listens, and its own port alone once it does, until it is disposed', async () => {
    const fronts = build()
    const asked = (port: number) => fronts.nameFrontCredentials({ isProxy: true, host: '127.0.0.1', port })
    expect(fronts.nameFront()).toBeUndefined()
    expect(asked(1)).toBeUndefined()

    await fronts.start()
    const front = fronts.nameFront()
    expect(front?.port).toBeGreaterThan(0)
    expect(asked(front?.port ?? 0)).toEqual({ username: front?.username, password: front?.secret })
    expect(asked((front?.port ?? 0) + 1)).toBeUndefined()
    await fronts.start()
    expect(fronts.nameFront()).toBe(front)

    await fronts.dispose()
    expect(fronts.nameFront()).toBeUndefined()
    expect(asked(front?.port ?? 0)).toBeUndefined()
  })

  it('is told to the report with a count of its own for each front', () => {
    build()
    expect(frontReadings().map(({ label, content, address, engine, refused }) => ({ label, content, address, engine, refused }))).toEqual([
      { label: 'name', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'bridge', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'tunnel', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'relay', content: 0, address: 0, engine: 0, refused: 0 },
      { label: 'reach', content: 0, address: 0, engine: 0, refused: 0 }
    ])
  })
})

describe('what the fronts ask and dial', () => {
  it('asks the verifier host\'s answer it was given, and dials the verifier\'s port for https only', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const asked: string[] = []
    const fronts = build({ askOutcome: async (host) => { asked.push(host); return { kind: 'content' } } })
    const open = fronts.relay.open
    const route = { counts: fronts.relay.counts, pace: fronts.relay.pace, tunnel: undefined, asks: fronts.relay.asks, dialAddress: async () => { throw new Error('unused') }, dialEngine: async () => { throw new Error('unused') } }
    const signal = new AbortController().signal
    // Port 80 has no listener to dial, so the opener refuses it after asking; port 443 dials 127.0.0.1 on the port given, where nothing listens here.
    await expect(open({ host: 'shop.orv', port: 80, url: 'http://shop.orv/', signal }, route)).rejects.toMatchObject({ status: 403 })
    await expect(open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal }, route)).rejects.toMatchObject({ status: 502 })
    expect(asked).toEqual(['shop.orv', 'shop.orv'])
  })

  it('refuses every question until the verifier host\'s answer is registered, and never guesses', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const fronts = build()
    const route = { counts: fronts.relay.counts, pace: fronts.relay.pace, tunnel: undefined, asks: fronts.relay.asks, dialAddress: async () => { throw new Error('unused') }, dialEngine: async () => { throw new Error('unused') } }
    await expect(fronts.relay.open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal: new AbortController().signal }, route)).rejects.toMatchObject({ status: 503 })
  })
})

describe('an app\'s third-party reach to a host on the integration path', () => {
  const signal = new AbortController().signal
  const through = (provider: RouteProvider | undefined, extra: Partial<Parameters<typeof createIntegrationFronts>[0]>, tunnel: TunnelKind | undefined = provider === undefined ? undefined : 'nym') => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    return build(extra).reach.through(() => provider, () => tunnel, APP)
  }
  const recording = (calls: string[]): RouteProvider => ({ connect: async (host, port) => { calls.push(`${host}:${String(port)}`); return new Socket() } })

  it('dials an address the chain gave over the app\'s route, by address', async () => {
    const calls: string[] = []
    const route = through(recording(calls), { askOutcome: async () => ({ kind: 'address', addresses: ['93.184.216.34'] }) })
    await route.connect('shop.orv', 443, signal)
    expect(calls).toEqual(['93.184.216.34:443'])
  })

  it('hands a name of the engine to the app\'s route as a name, and looks nothing up here', async () => {
    const calls: string[] = []
    const looked: string[] = []
    const route = through(recording(calls), { askOutcome: async () => ({ kind: 'engine' }), lookupDirect: async (host) => { looked.push(host); return [] } })
    await route.connect('shop.orv', 443, signal)
    expect({ calls, looked }).toEqual({ calls: ['shop.orv:443'], looked: [] })
  })

  it('judges the addresses this computer\'s resolver gives for an app with no route, and dials none that is on this computer or its network', async () => {
    const looked: string[] = []
    const route = through(undefined, { askOutcome: async () => ({ kind: 'engine' }), lookupDirect: async (host) => { looked.push(host); return ['127.0.0.1', '10.0.0.5', '192.168.0.1'] } })
    await expect(route.connect('shop.orv', 443, signal)).rejects.toThrow()
    expect(looked).toEqual(['shop.orv'])
  })

  it('does not carry content: the verifier\'s certificate is none this dial trusts', async () => {
    const calls: string[] = []
    const route = through(recording(calls), { askOutcome: async () => ({ kind: 'content' }) })
    await expect(route.connect('shop.orv', 443, signal)).rejects.toMatchObject({ status: 403 })
    expect(calls).toEqual([])
  })

  it('refuses a port that is neither 443 nor 80 and a name that is not on the path, asking the chain nothing', async () => {
    const asked: string[] = []
    const route = through(recording([]), { askOutcome: async (host) => { asked.push(host); return { kind: 'engine' } } })
    await expect(route.connect('shop.orv', 8443, signal)).rejects.toMatchObject({ status: 403 })
    await expect(route.connect('example.com', 443, signal)).rejects.toMatchObject({ status: 403 })
    expect(asked).toEqual([])
  })
})

describe('the route each front asks the chain on', () => {
  const signal = new AbortController().signal
  const PUBLIC = '93.184.216.34'
  const ONE_DIAL = (): RouteProvider => ({ connect: async () => new Socket() })

  it('is the relay\'s own, which is on no tunnel profile', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const askedOn: Array<TunnelKind | undefined> = []
    const fronts = build({ askOutcome: async (_host, route) => { askedOn.push(route); return { kind: 'stop', reason: 'not-found' } } })
    const route = { counts: fronts.relay.counts, pace: fronts.relay.pace, tunnel: undefined, asks: fronts.relay.asks, dialAddress: async () => { throw new Error('unused') }, dialEngine: async () => { throw new Error('unused') } }
    await fronts.relay.open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal }, route).catch(() => undefined)
    expect(askedOn).toEqual([undefined])
  })

  it.each<TunnelKind>(['nym', 'socks5', 'integration'])('is the tunnel an app\'s route leaves by for its reach, read with the route when the request begins: %s', async (tunnel) => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const askedOn: Array<TunnelKind | undefined> = []
    const reach = build({ askOutcome: async (_host, route) => { askedOn.push(route); return { kind: 'address', addresses: [PUBLIC] } } }).reach.through(ONE_DIAL, () => tunnel, APP)
    await reach.connect('shop.orv', 443, signal)
    expect(askedOn).toEqual([tunnel])
  })

  it('is none for an app with no route, which the host answers on its own road', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const askedOn: Array<TunnelKind | undefined> = []
    const ended = new AbortController()
    const reach = build({ askOutcome: async (_host, route) => { askedOn.push(route); ended.abort(); return { kind: 'address', addresses: [PUBLIC] } } }).reach.through(() => undefined, () => 'nym', APP)
    await reach.connect('shop.orv', 443, ended.signal).catch(() => undefined)
    expect(askedOn).toEqual([undefined])
  })

  it('is never guessed for a route that names no tunnel: the request is refused 503 and the chain is not asked', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const asked: string[] = []
    const reach = build({ askOutcome: async (host) => { asked.push(host); return { kind: 'engine' } } }).reach.through(ONE_DIAL, () => undefined, APP)
    await expect(reach.connect('shop.orv', 443, signal)).rejects.toMatchObject({ status: 503 })
    expect(asked).toEqual([])
    expect(frontReadings().find((reading) => reading.label === 'reach')).toMatchObject({ refused: 1, lastRefusal: 'outcome-failed' })
  })

  it('is the tunnel a tunnel front was made for, and none for the front of the whole browser\'s tunnel', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const askedOn: Array<TunnelKind | undefined> = []
    const fronts = build({ askOutcome: async (_host, route) => { askedOn.push(route); return { kind: 'address', addresses: [PUBLIC] } } })
    const target = { host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal }
    for (const tunnel of ['nym', 'socks5', undefined] as const) await fronts.tunnel(ONE_DIAL, tunnel)(target)
    expect(askedOn).toEqual(['nym', 'socks5', undefined])
  })

  it('holds each app\'s waiting requests apart: an app that filled its places leaves another app, and a front, its own', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const release: Array<() => void> = []
    const fronts = build({ askOutcome: async () => await new Promise<never>((_, reject) => { release.push(() => { reject(new Error('over')) }) }) })
    const reach = (origin: string) => fronts.reach.through(ONE_DIAL, () => 'nym', origin)
    const busy = 'https://busy.example'
    const waiting = Array.from({ length: MAX_ASKS_PER_APP }, (_, index) => reach(busy).connect(`n${String(index)}.orv`, 443, signal).catch(() => undefined))
    await expect(reach(busy).connect('over.orv', 443, signal)).rejects.toMatchObject({ status: 503, reason: NAME_BUSY })
    const other = reach('https://other.example').connect('other.orv', 443, signal).catch(() => undefined)
    const front = fronts.tunnel(ONE_DIAL, 'nym')({ host: 'page.orv', port: 443, url: 'https://page.orv/', signal }).catch(() => undefined)
    expect(release).toHaveLength(MAX_ASKS_PER_APP + 2)
    for (const end of release) end()
    await Promise.all([...waiting, other, front])
  })

  it('holds each tunnel front\'s waiting connections apart from every other front\'s', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const release: Array<() => void> = []
    const fronts = build({ askOutcome: async () => await new Promise<never>((_, reject) => { release.push(() => { reject(new Error('over')) }) }) })
    const target = (host: string) => ({ host, port: 443, url: `https://${host}/`, signal })
    const nym = fronts.tunnel(ONE_DIAL, 'nym')
    const proxy = fronts.tunnel(ONE_DIAL, 'socks5')
    const waiting = Array.from({ length: MAX_ASKS_PER_FRONT }, (_, index) => nym(target(`n${String(index)}.orv`)).catch(() => undefined))
    await expect(nym(target('over.orv'))).rejects.toMatchObject({ status: 503, reason: NAME_BUSY })
    const other = proxy(target('other.orv')).catch(() => undefined)
    expect(release).toHaveLength(MAX_ASKS_PER_FRONT + 1)
    for (const end of release) end()
    await Promise.all([...waiting, other])
  })
})

// A request an app makes goes through Node, which never sees the computer's proxy (T20): where no route carries it, the connection is made only when
// the system names no proxy for what is dialled, and what is asked about is the address, or the name only when the engine owns it.
describe('an app\'s reach with no route of its own', () => {
  const NAME = 'shop.orv'
  const PUBLIC = '93.184.216.34'
  const rigged = (extra: Partial<Parameters<typeof createIntegrationFronts>[0]>) => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    return build(extra).reach.through(() => undefined, () => undefined, APP)
  }
  /** A signal that ends as soon as the system has been asked, so that a dial the answer allows is abandoned before it reaches anything. */
  const endingWhenAsked = (asked: string[]): { signal: AbortSignal, answer: (answer: string) => (url: string) => Promise<string> } => {
    const ended = new AbortController()
    return { signal: ended.signal, answer: (answer) => async (url) => { asked.push(url); ended.abort(); return answer } }
  }

  it('asks the system about the address the chain gave, never the name, and refuses it while a proxy applies', async () => {
    const asked: string[] = []
    const route = rigged({ askOutcome: async () => ({ kind: 'address', addresses: [PUBLIC] }), systemAnswer: async (url) => { asked.push(url); return 'PROXY corp.example:3128' } })
    await expect(route.connect(NAME, 443, new AbortController().signal)).rejects.toMatchObject({ status: 403, reason: REACH_PROXY_APPLIES })
    expect(asked).toEqual([`https://${PUBLIC}/`])
  })

  it('asks the system about the name when the engine owns it, and looks nothing up while a proxy applies', async () => {
    const asked: string[] = []
    const looked: string[] = []
    const route = rigged({ askOutcome: async () => ({ kind: 'engine' }), engineAnswer: async (url) => { asked.push(url); return 'SOCKS5 127.0.0.1:9050' }, lookupDirect: async (host) => { looked.push(host); return [PUBLIC] } })
    await expect(route.connect(NAME, 443, new AbortController().signal)).rejects.toMatchObject({ status: 403, reason: REACH_PROXY_APPLIES })
    expect({ asked, looked }).toEqual({ asked: [`https://${NAME}/`], looked: [] })
  })

  it('counts a question that cannot be answered as a proxy', async () => {
    const route = rigged({ askOutcome: async () => ({ kind: 'address', addresses: [PUBLIC] }), systemAnswer: async () => { throw new Error('the system cannot be asked yet') } })
    await expect(route.connect(NAME, 443, new AbortController().signal)).rejects.toMatchObject({ status: 403, reason: REACH_PROXY_APPLIES })
  })

  it('goes on to the dial when the system names no proxy', async () => {
    const asked: string[] = []
    const { signal, answer } = endingWhenAsked(asked)
    const route = rigged({ askOutcome: async () => ({ kind: 'address', addresses: [PUBLIC] }), systemAnswer: answer('DIRECT') })
    const error = await route.connect(NAME, 443, signal).then(() => undefined, (caught: unknown) => caught)
    expect(error).not.toMatchObject({ reason: REACH_PROXY_APPLIES })
    expect(asked).toEqual([`https://${PUBLIC}/`])
  })

  it('asks nothing of the system when a route carries it: the route is the app\'s proxy', async () => {
    const asked: string[] = []
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const calls: string[] = []
    const through = build({ askOutcome: async () => ({ kind: 'address', addresses: [PUBLIC] }), systemAnswer: async (url) => { asked.push(url); return 'PROXY corp.example:3128' } })
      .reach.through(() => ({ connect: async (host, port) => { calls.push(`${host}:${String(port)}`); return new Socket() } }), () => 'socks5', APP)
    await through.connect(NAME, 443, new AbortController().signal)
    expect({ asked, calls }).toEqual({ asked: [], calls: [`${PUBLIC}:443`] })
  })

  it('reads the route once for the whole request, so a tunnel switched off during the ask does not make it a direct connection', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const calls: string[] = []
    let routed = true
    const provider: RouteProvider = { connect: async (host, port) => { calls.push(`${host}:${String(port)}`); return new Socket() } }
    const through = build({ askOutcome: async () => { routed = false; return { kind: 'address', addresses: [PUBLIC] } }, systemAnswer: async () => { throw new Error('a routed request asks no one') } })
      .reach.through(() => routed ? provider : undefined, () => routed ? 'nym' : undefined, APP)
    await through.connect(NAME, 443, new AbortController().signal)
    expect(calls).toEqual([`${PUBLIC}:443`])
  })

  it('records no decision: Node\'s TLS reads none, and the one a tab\'s connection to the same name waits on is not this request\'s to set', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const through = build({ askOutcome: async () => ({ kind: 'address', addresses: [PUBLIC] }) }).reach.through(() => ({ connect: async () => new Socket() }), () => 'nym', APP)
    await through.connect(NAME, 443, new AbortController().signal)
    expect(NAME_ROUTER.decisionOf(NAME, undefined)).toBeUndefined()
  })
})

describe('the name front when it cannot start', () => {
  const failing = (failures: number): { startFront: NonNullable<Parameters<typeof createIntegrationFronts>[0]['startFront']>, starts: () => number, closed: () => number } => {
    let starts = 0
    let closed = 0
    return {
      starts: () => starts,
      closed: () => closed,
      startFront: async () => {
        starts += 1
        if (starts <= failures) throw new Error('listen EADDRINUSE')
        return { port: 40_000 + starts, username: 'orivon', secret: 'secret', credentials: () => undefined, close: async () => { closed += 1 } } satisfies NameFront
      }
    }
  }
  const nameReading = () => frontReadings().find((reading) => reading.label === 'name')

  it('says in the report that it is down, and that it is up once it listens', async () => {
    vi.useFakeTimers()
    const { startFront } = failing(1)
    const fronts = build({ startFront })
    expect(nameReading()?.listening).toBe(false)
    await expect(fronts.start()).rejects.toThrow('EADDRINUSE')
    expect(nameReading()?.listening).toBe(false)
    expect(fronts.nameFront()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(START_RETRY_MS)
    expect(nameReading()?.listening).toBe(true)
    expect(fronts.nameFront()?.port).toBe(40_002)
  })

  it('names the front that did not start, so the log says which one is down', async () => {
    vi.useFakeTimers()
    const refusing = async (): Promise<never> => { throw new Error('listen EADDRINUSE') }
    await expect(build({ startBridge: refusing }).start()).rejects.toThrow('the bridge front did not start: listen EADDRINUSE')
    await expect(build({ startFront: refusing }).start()).rejects.toThrow('the name front did not start: listen EADDRINUSE')
  })

  it('keeps the words the bridge noted for the sheet across a restart of its listener', async () => {
    vi.useFakeTimers()
    const fronts = build({
      startBridge: async (deps) => {
        deps.failures?.note('shop.example', 443, 'refused')
        throw new Error('listen EADDRINUSE')
      }
    })
    await expect(fronts.start()).rejects.toThrow()
    expect(fronts.bridgeReasonFor('shop.example', 443)).toBe('refused')
    expect(fronts.bridgeReasonFor('other.example', 443)).toBeUndefined()
  })

  it('tries again by itself with longer waits, up to a ceiling, until it listens', async () => {
    vi.useFakeTimers()
    const { startFront, starts } = failing(4)
    const fronts = build({ startFront })
    await expect(fronts.start()).rejects.toThrow()
    expect(starts()).toBe(1)
    await vi.advanceTimersByTimeAsync(START_RETRY_MS - 1)
    expect(starts()).toBe(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(starts()).toBe(2)
    await vi.advanceTimersByTimeAsync(2 * START_RETRY_MS)
    expect(starts()).toBe(3)
    await vi.advanceTimersByTimeAsync(4 * START_RETRY_MS)
    expect(starts()).toBe(4)
    await vi.advanceTimersByTimeAsync(Math.min(8 * START_RETRY_MS, START_RETRY_MAX_MS))
    expect(starts()).toBe(5)
    expect(fronts.nameFront()).toBeDefined()
    await vi.advanceTimersByTimeAsync(10 * START_RETRY_MAX_MS)
    expect(starts()).toBe(5)
  })

  it('is started again by a second call after a failure, without waiting for the timer', async () => {
    vi.useFakeTimers()
    const { startFront, starts } = failing(1)
    const fronts = build({ startFront })
    await expect(fronts.start()).rejects.toThrow()
    await fronts.start()
    expect(starts()).toBe(2)
    expect(fronts.nameFront()).toBeDefined()
  })

  it('stops trying once the fronts are disposed', async () => {
    vi.useFakeTimers()
    const { startFront, starts } = failing(10)
    const fronts = build({ startFront })
    await expect(fronts.start()).rejects.toThrow()
    await fronts.dispose()
    await vi.advanceTimersByTimeAsync(10 * START_RETRY_MAX_MS)
    expect(starts()).toBe(1)
  })

  it('closes a front that finished starting after the fronts were disposed, and leaves none listening', async () => {
    let finish: (front: NameFront) => void = () => {}
    let closed = 0
    const fronts = build({ startFront: async () => await new Promise<NameFront>((resolve) => { finish = resolve }) })
    const starting = fronts.start()
    const disposing = fronts.dispose()
    finish({ port: 1, username: 'orivon', secret: 'secret', credentials: () => undefined, close: async () => { closed += 1 } })
    await Promise.all([starting, disposing])
    expect(closed).toBeGreaterThan(0)
    expect(fronts.nameFront()).toBeUndefined()
    expect(nameReading()?.listening).toBe(false)
  })

  it('can be started again after it was disposed', async () => {
    const { startFront, starts } = failing(0)
    const fronts = build({ startFront })
    await fronts.start()
    await fronts.dispose()
    await fronts.start()
    expect(starts()).toBe(2)
    expect(fronts.nameFront()?.port).toBe(40_002)
  })
})


describe('a connection kept open for a host that another front answers another way', () => {
  const signal = new AbortController().signal

  it('is ended by the other front: the fronts share one registry, since the partition stamp reads one decision for the host', async () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const answer: { now: NameOutcome } = { now: { kind: 'address', addresses: ['93.184.216.34'] } }
    const fronts = build({ askOutcome: async () => answer.now })
    const kept = new Socket()
    const relayRoute = { counts: fronts.relay.counts, pace: fronts.relay.pace, tunnel: undefined, asks: fronts.relay.asks, dialAddress: async () => kept, dialEngine: async () => { throw new Error('unused') } }
    await fronts.relay.open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal }, relayRoute)

    answer.now = { kind: 'engine' }
    const carried = new Socket()
    const open = fronts.tunnel(() => ({ connect: async () => carried }), undefined)
    await open({ host: 'shop.orv', port: 443, url: 'https://shop.orv/', signal })

    expect({ kept: kept.destroyed, carried: carried.destroyed }).toEqual({ kept: true, carried: false })
  })
})
