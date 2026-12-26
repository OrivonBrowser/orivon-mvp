// An instance of a hosted integration on a tunnel's route starts at the first call that needs it and sleeps when unused; the loopback rule keeps
// the hosts of one route away from the local ports a host of another route listens on.
import type { NetworkInterfaceInfo } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { AcquireResult, HostPool, HostSpec } from '../host-pool.js'
import { createCallsInFlight } from '../calls-in-flight.js'
import { createLoopbackRule, createRouteInstances, holdsAddress, hostNetOptions, toldItsRoute } from '../route-instances.js'
import type { RouteFor } from '../../../broker/route/provider.js'
import type { TunnelKind } from '../../route/route-state.js'

const ORIGIN = 'https://offer.example'
const NODE = integrationPrincipal(ORIGIN, 'node')!
const OTHER = integrationPrincipal(ORIGIN, 'other')!

const own = (extra: Partial<HostSpec> = {}): HostSpec => ({
  principal: NODE,
  origin: ORIGIN,
  declarationId: 'node',
  kind: 'installed',
  allowedInPrivate: true,
  background: true,
  egress: true,
  tunnel: false,
  entryUrl: `${ORIGIN}/node.html`,
  source: { storage: undefined as never, bundleHash: 'h' },
  ...extra
})

function setup (options: { spec?: HostSpec | null, busy?: (principal: string, route: TunnelKind) => boolean, ok?: boolean, oneRoute?: (principal: string) => boolean, onNodeServing?: (listener: () => void) => () => void } = {}) {
  const resolved: Array<HostSpec | null> = []
  const acquired: Array<[string, TunnelKind | undefined]> = []
  const slept: Array<[string, TunnelKind | undefined]> = []
  const touched: Array<[string, TunnelKind | undefined]> = []
  let sleepRoutes = 0
  const pool: Pick<HostPool, 'acquire' | 'sleep' | 'sleepRoutes' | 'touch'> = {
    acquire: async (principal, resolve, route) => {
      acquired.push([principal, route])
      resolved.push(resolve())
      return options.ok === false ? { ok: false, reason: 'failed' } : { ok: true, adapter: {} as never } satisfies AcquireResult
    },
    sleep: async (principal, route) => { slept.push([principal, route]) },
    sleepRoutes: async () => { sleepRoutes += 1 },
    touch: (principal, route) => { touched.push([principal, route]) }
  }
  const timers: Array<{ run: () => void, ms: number, cancelled: boolean }> = []
  const clock = { at: 1_000 }
  const instances = createRouteInstances({
    pool,
    specOf: () => options.spec === undefined ? own() : options.spec,
    ...(options.busy === undefined ? {} : { busy: options.busy }),
    ...(options.oneRoute === undefined ? {} : { oneRoute: options.oneRoute }),
    ...(options.onNodeServing === undefined ? {} : { onNodeServing: options.onNodeServing }),
    idleMs: 600,
    now: () => clock.at,
    setTimer: (run, ms) => { const timer = { run, ms, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true } }
  })
  return { instances, resolved, acquired, slept, touched, timers, clock, sleepRoutes: () => sleepRoutes }
}

describe('a node, which has one route', () => {
  it('has no instance on a route: a page that declares a port to listen on is refused, nothing is acquired and no idle timer runs', async () => {
    const { instances, acquired, resolved, timers } = setup({ oneRoute: (principal) => principal === NODE })
    expect(await instances.start(NODE, 'nym')).toEqual({ ok: false, reason: 'unknown' })
    expect(await instances.start(NODE, 'socks5')).toEqual({ ok: false, reason: 'unknown' })
    expect(acquired).toEqual([])
    expect(resolved).toEqual([])
    expect(timers).toEqual([])
  })

  it('leaves another integration its instances, so the rule is the declaration\'s and no id\'s', async () => {
    const { instances, acquired } = setup({ oneRoute: (principal) => principal === OTHER })
    expect((await instances.start(NODE, 'nym')).ok).toBe(true)
    expect(acquired).toEqual([[NODE, 'nym']])
  })

  it('never carries the one-time offer of an earlier node into an instance: an instance\'s spec has the files and the hash of the own host\'s and no offer', async () => {
    const offer = async (): Promise<undefined> => undefined
    const { instances, resolved } = setup({ spec: own({ source: { storage: undefined as never, bundleHash: 'h', offer } }) })
    await instances.start(NODE, 'nym')
    expect(resolved[0]?.source).toMatchObject({ storage: undefined, bundleHash: 'h' })
    expect(resolved[0]?.source.offer).toBeUndefined()
    // The one thing an instance is lent: the route it is on.
    expect(resolved[0]?.source.values?.()).toEqual({ 'orivon-route': resolved[0]?.route })
    expect(Object.keys(resolved[0]?.source ?? {})).not.toContain('offer')
  })
})

describe('an instance on a route', () => {
  it('starts from the declaration\'s own spec on that route and never in the background', async () => {
    const { instances, resolved, acquired, touched } = setup()
    expect((await instances.start(NODE, 'nym')).ok).toBe(true)
    expect(acquired).toEqual([[NODE, 'nym']])
    expect(resolved[0]).toMatchObject({ principal: NODE, route: 'nym', background: false, kind: 'installed', egress: true })
    expect(touched).toEqual([[NODE, 'nym']])
  })

  it('is refused for an integration with no installed host, an on-the-fly one and a tunnel, which has no instance on a route', async () => {
    for (const spec of [null, own({ kind: 'on-the-fly' }), own({ tunnel: true })]) {
      const { instances, resolved } = setup({ spec })
      await instances.start(NODE, 'nym')
      expect(resolved).toEqual([null])
    }
  })

  it('puts the instance to sleep once it has gone unused for the idle time, and a call in the meantime moves the moment back', async () => {
    const { instances, slept, timers, clock } = setup()
    await instances.start(NODE, 'nym')
    expect(timers).toHaveLength(1)
    clock.at += 500
    await instances.start(NODE, 'nym')
    expect(timers).toHaveLength(1)
    clock.at += 200
    timers[0]!.run()
    expect(slept).toEqual([])
    expect(timers).toHaveLength(2)
    clock.at += 600
    timers[1]!.run()
    expect(slept).toEqual([[NODE, 'nym']])
  })

  it('keeps one idle timer for each route of each integration, and puts to sleep only the one that is idle', async () => {
    const { instances, slept, timers, clock } = setup()
    await instances.start(NODE, 'nym')
    clock.at += 300
    await instances.start(NODE, 'socks5')
    expect(timers).toHaveLength(2)
    clock.at += 400
    timers[0]!.run()
    expect(slept).toEqual([[NODE, 'nym']])
  })

  it('counts a call as use for an instance the busy check protects, and does not put it to sleep', async () => {
    let busy = true
    const { instances, slept, timers, clock } = setup({ busy: () => busy })
    await instances.start(NODE, 'nym')
    clock.at += 700
    timers[0]!.run()
    expect(slept).toEqual([])
    busy = false
    clock.at += 700
    timers.at(-1)!.run()
    expect(slept).toEqual([[NODE, 'nym']])
  })

  it('arms no timer for a start that failed', async () => {
    const { instances, timers } = setup({ ok: false })
    expect((await instances.start(NODE, 'nym')).ok).toBe(false)
    expect(timers).toHaveLength(0)
  })

  it('puts every instance to sleep at once and cancels their timers when a tunnel moved', async () => {
    const { instances, timers, sleepRoutes } = setup()
    await instances.start(NODE, 'nym')
    await instances.start(NODE, 'socks5')
    await instances.sleepAll()
    expect(sleepRoutes()).toBe(1)
    expect(timers.every((timer) => timer.cancelled)).toBe(true)
  })

  it('cancels its timers when the browser quits', async () => {
    const { instances, timers } = setup()
    await instances.start(NODE, 'nym')
    instances.shutdown()
    expect(timers[0]!.cancelled).toBe(true)
  })
})

describe('the loopback rule on a tunnel the nodes do not run through', () => {
  /** The nodes serve a website of `nym` only: the rule is the browser's own, asked at each call. */
  const onlyNym = (tunnel: string): boolean => tunnel === 'nym'

  it('refuses every local port to a host on a route the nodes may not serve, though no host holds it yet, and serves the route they may', () => {
    const rule = createLoopbackRule(onlyNym)
    for (const port of [5001, 24451, 65_535]) {
      expect(rule.gateFor('socks5')(port), `socks5 reaches ${String(port)}`).toBe(false)
      expect(rule.gateFor('integration')(port), `integration reaches ${String(port)}`).toBe(false)
      expect(rule.gateFor('nym')(port), `nym reaches ${String(port)}`).toBe(true)
      expect(rule.gateFor('own')(port), `own reaches ${String(port)}`).toBe(true)
    }
  })

  it('refuses a listener on that route alone, and reads the nodes\' rule at each call', () => {
    let nodes = new Set<string>(['nym'])
    const rule = createLoopbackRule((tunnel) => nodes.has(tunnel))
    expect(rule.mayListen('own')).toBe(true)
    expect(rule.mayListen('nym')).toBe(true)
    expect(rule.mayListen('socks5')).toBe(false)
    const gate = rule.gateFor('nym')
    expect(gate(5001)).toBe(true)
    nodes = new Set()
    expect(gate(5001)).toBe(false)
    expect(rule.mayListen('nym')).toBe(false)
  })

  it('keeps a route the nodes may serve as before: a port another route holds is refused, the rest is served', () => {
    const rule = createLoopbackRule(onlyNym)
    rule.hold('own', 5001)
    expect(rule.gateFor('nym')(5001)).toBe(false)
    expect(rule.gateFor('nym')(5002)).toBe(true)
  })
})

describe('the loopback rule', () => {
  it('lets a host reach a local port nobody listens on, and one its own route holds', () => {
    const rule = createLoopbackRule()
    expect(rule.gateFor('own')(5001)).toBe(true)
    rule.hold('own', 5001)
    expect(rule.gateFor('own')(5001)).toBe(true)
    expect(rule.gateFor('nym')(5002)).toBe(true)
  })

  it('keeps a host away from a local port a host on another route holds, whichever of the two is the instance', () => {
    const rule = createLoopbackRule()
    rule.hold('own', 5001)
    rule.hold('nym', 5002)
    expect(rule.gateFor('nym')(5001)).toBe(false)
    expect(rule.gateFor('socks5')(5001)).toBe(false)
    expect(rule.gateFor('own')(5002)).toBe(false)
    expect(rule.gateFor('socks5')(5002)).toBe(false)
    expect(rule.gateFor('nym')(5002)).toBe(true)
  })

  it('reads the port at each call, so a listener that closed is reached again, and one closed twice releases once', () => {
    const rule = createLoopbackRule()
    const gate = rule.gateFor('nym')
    const release = rule.hold('own', 5001)
    const second = rule.hold('own', 5001)
    expect(gate(5001)).toBe(false)
    release()
    release()
    expect(gate(5001)).toBe(false)
    second()
    expect(gate(5001)).toBe(true)
  })

  it('holds a port for two routes at once, and releases each alone', () => {
    const rule = createLoopbackRule()
    const a = rule.hold('own', 5001)
    rule.hold('nym', 5001)
    expect(rule.gateFor('own')(5001)).toBe(false)
    expect(rule.gateFor('nym')(5001)).toBe(false)
    a()
    expect(rule.gateFor('nym')(5001)).toBe(true)
    expect(rule.gateFor('own')(5001)).toBe(false)
  })
})

describe('instances of two integrations', () => {
  it('are files apart: each integration\'s idle moment is its own', async () => {
    const acquire = vi.fn(async () => ({ ok: true, adapter: {} as never }) satisfies AcquireResult)
    const timers: Array<() => void> = []
    const instances = createRouteInstances({
      pool: { acquire, sleep: async () => {}, sleepRoutes: async () => {}, touch: () => {} },
      specOf: (principal) => own({ principal }),
      setTimer: (run) => { timers.push(run); return () => {} }
    })
    await instances.start(NODE, 'nym')
    await instances.start(OTHER, 'nym')
    expect(timers).toHaveLength(2)
  })
})

describe('when whether the nodes serve a tunnel\'s websites changes', () => {
  it('puts every instance to sleep, so a listener or a loopback stream opened under the old answer does not stay open, and stops hearing at shutdown', async () => {
    const heard = new Set<() => void>()
    const { instances, sleepRoutes, timers } = setup({ onNodeServing: (listener) => { heard.add(listener); return () => { heard.delete(listener) } } })
    await instances.start(NODE, 'nym')
    expect(sleepRoutes()).toBe(0)
    for (const listener of [...heard]) listener()
    await Promise.resolve()
    expect(sleepRoutes()).toBe(1)
    expect(timers.every((timer) => timer.cancelled)).toBe(true)
    instances.shutdown()
    expect(heard.size).toBe(0)
  })
})

describe('the net of a host', () => {
  const routeVia = (kind: TunnelKind): RouteFor => () => ({ provider: { connect: async () => { throw new Error(`no ${kind}`) } } })

  it('holds a name to the grant on the own host and on every route, so no integration can reach this computer through a public name', () => {
    const rule = createLoopbackRule()

    expect(hostNetOptions(undefined, routeVia, rule).checkResolvedAnswers).toBe(true)
    expect(hostNetOptions('nym', routeVia, rule).checkResolvedAnswers).toBe(true)
    expect(hostNetOptions('socks5', routeVia, rule).checkResolvedAnswers).toBe(true)
  })

  it('gives the own host no route and a tunnel\'s instance that tunnel\'s, each behind the loopback rule of its own label', () => {
    const rule = createLoopbackRule()
    rule.hold('nym', 9050)

    const own = hostNetOptions(undefined, routeVia, rule)
    const onNym = hostNetOptions('nym', routeVia, rule)

    expect(own.routeFor).toBeUndefined()
    expect(onNym.routeFor).toBeDefined()
    expect(own.loopbackGate?.(9050)).toBe(false)
    expect(onNym.loopbackGate?.(9050)).toBe(true)
  })
})

describe('the addresses this computer holds', () => {
  const info = (address: string): NetworkInterfaceInfo => ({ address, netmask: '255.255.0.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr: `${address}/16` })

  it('are read at each ask, so a tunnel interface that came up since the last dial counts', () => {
    let interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = { eth0: [info('192.168.1.5')] }
    expect(holdsAddress('198.18.0.1', () => interfaces)).toBe(false)
    interfaces = { eth0: [info('192.168.1.5')], utun5: [info('198.18.0.1')] }
    expect(holdsAddress('198.18.0.1', () => interfaces)).toBe(true)
    expect(holdsAddress('198.18.3.7', () => interfaces)).toBe(false)
  })

  it('are all of them when the interfaces cannot be read, and none when an interface has no address', () => {
    expect(holdsAddress('198.18.3.7', () => { throw new Error('no interfaces') })).toBe(true)
    expect(holdsAddress('198.18.3.7', () => ({ eth0: undefined }))).toBe(false)
  })

  it('are what a host\'s net asks about the answers of a fake-IP proxy, on the own host and on every route', () => {
    const rule = createLoopbackRule()
    const routeVia = (kind: TunnelKind): RouteFor => () => ({ provider: { connect: async () => { throw new Error(`no ${kind}`) } } })
    expect(hostNetOptions(undefined, routeVia, rule).ownAddress).toBe(holdsAddress)
    expect(hostNetOptions('nym', routeVia, rule).ownAddress).toBe(holdsAddress)
  })
})

describe('how long an instance is kept', () => {
  const made = (idleMs?: number) => {
    const clock = { at: 1_000 }
    const calls = createCallsInFlight(() => clock.at)
    const slept: string[] = []
    let timer: { run: () => void, ms: number } | undefined
    const instances = createRouteInstances({
      pool: { acquire: async () => ({ ok: true, adapter: {} as never }), sleep: async (principal) => { slept.push(principal) }, sleepRoutes: async () => {}, touch: () => {} },
      specOf: () => own(idleMs === undefined ? {} : { idleMs }),
      calls,
      now: () => clock.at,
      setTimer: (run, ms) => { timer = { run, ms }; return () => {} }
    })
    const pass = (ms: number): void => { clock.at += ms; timer?.run() }
    return { instances, calls, slept, pass, waits: () => timer?.ms }
  }

  it('is its spec\'s own idle time, and ten minutes where the spec says none', async () => {
    const quick = made(60_000)
    await quick.instances.start(NODE, 'nym')
    expect(quick.waits()).toBe(60_000)
    const slow = made()
    await slow.instances.start(NODE, 'nym')
    expect(slow.waits()).toBe(600_000)
  })

  it('does not end while the instance answers a call, and counts from the answer', async () => {
    const { instances, calls, slept, pass } = made(60_000)
    await instances.start(NODE, 'nym')
    const answered = calls.hold(NODE, 'nym')
    pass(600_000)
    expect(slept).toEqual([])
    pass(30_000)
    answered()
    pass(59_999)
    expect(slept).toEqual([])
    pass(1)
    expect(slept).toEqual([NODE])
  })
})

describe('what an integration\'s own host is told of its route', () => {
  it('names the tunnel it leaves by, as it is at each ask, beside what its package lends', () => {
    let route: TunnelKind | undefined
    const values = toldItsRoute(own({ source: { storage: undefined as never, bundleHash: 'h', values: () => ({ lent: 'a' }) } }), () => route)?.source.values
    expect(values?.()).toEqual({ lent: 'a' })
    route = 'nym'
    expect(values?.()).toEqual({ lent: 'a', 'orivon-route': 'nym' })
  })

  it('leaves a host that is lent nothing as it is', () => {
    const spec = own()
    expect(toldItsRoute(spec, () => 'nym')).toBe(spec)
    expect(toldItsRoute(null, () => 'nym')).toBeNull()
  })
})
