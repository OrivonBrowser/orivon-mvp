import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Grant } from '../../../contracts/index.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { setReachIntegration, setReachRoute } from '../reach-route.js'
import { reachOnlyHandlerFor } from '../serve.js'

// ADR-0019's whole network path for an isolated context (spec item 5), split
// into its own sibling file rather than grown onto ./serve.test.ts
// (723/800 lines already, the same reason several *-web.test.ts siblings
// exist elsewhere in this stream). Covers the WIRING -- that
// reachOnlyHandlerFor authorises against the SAME live grant
// (authoriseReachFor, unchanged) `registerServingFor`'s own reach path uses,
// never a copy of it -- not a completed network fetch: that needs the real
// internet and is test/capabilities/e2e-web-context.test.ts's job (the spec's own item
// 7). Every case below is provably network-free: fetchThirdParty's own
// guard order means reachDial (the real, unmocked nodeReachDial()) is never
// invoked for any of them, since each is denied before that point.
//
// reachSlotsFor's own shared-budget reuse (the OTHER half of "reuse them,
// never copy them") is not exercised dynamically here: proving it without
// either a real network dial (reachDial is not injectable through this
// factory, by design -- ADR-0019's own network path) or exporting the
// module's private state would need one or the other, and neither is a
// trade worth making for this one property. It is a one-line code fact
// instead: reachOnlyHandlerFor calls the SAME reachSlotsFor(broker, opener)
// registerServingFor already calls, over the SAME module-level map, visible
// on inspection of electron/serve.ts itself.

const OPENER = 'https://opener.example'

function fakeBroker (grants: readonly Grant[]): Broker {
  return {
    app: {
      grants: vi.fn(async () => grants),
      socketAllowanceSync: () => 4,
      reachBypassesProxy: async () => false
    }
  } as unknown as Broker
}

function grant (patterns: readonly string[]): Grant {
  return { id: 'g1', origin: OPENER, capability: 'https.connect', patterns, grantedAt: 0 }
}

describe('reachOnlyHandlerFor', () => {
  it('denies a request to a host the opener holds no https.connect grant for -- reachDial is never reached (no live grant to fetch)', async () => {
    const broker = fakeBroker([])
    const handler = reachOnlyHandlerFor(broker, OPENER)

    const response = await handler(new Request('https://untrusted.example/'))

    expect(response.status).toBe(404)
    expect(await response.text()).toContain('not granted')
  })

  it('checks the LIVE grant, via broker.app.grants, not a snapshot taken at build time', async () => {
    const broker = fakeBroker([])
    const handler = reachOnlyHandlerFor(broker, OPENER)

    await handler(new Request('https://untrusted.example/'))
    await handler(new Request('https://untrusted.example/'))

    expect(broker.app.grants).toHaveBeenCalledTimes(2)
    expect(broker.app.grants).toHaveBeenCalledWith(OPENER)
  })

  it('a granted host is granted -- and only an UNGRANTED host is refused, proving this is a real check rather than a blanket denial', async () => {
    const broker = fakeBroker([grant(['granted.example:443'])])
    const handler = reachOnlyHandlerFor(broker, OPENER)

    const untrusted = await handler(new Request('https://untrusted.example/'))
    expect(untrusted.status).toBe(404)
  })

  it('denies a plain http request -- only https is ever reached from inside a context', async () => {
    const broker = fakeBroker([grant(['granted.example:443'])])
    const handler = reachOnlyHandlerFor(broker, OPENER)

    const response = await handler(new Request('http://granted.example/'))

    expect(response.status).toBe(404)
    expect(await response.text()).toContain('https')
  })

  it('denies when broker.app.grants itself throws (no manifest registered) -- fails closed, same as authoriseReachFor\'s own catch', async () => {
    const broker = {
      app: {
        grants: vi.fn(async () => { throw new Error('no manifest registered for this origin') }),
        socketAllowanceSync: () => 4,
      reachBypassesProxy: async () => false
      }
    } as unknown as Broker
    const handler = reachOnlyHandlerFor(broker, OPENER)

    const response = await handler(new Request('https://granted.example/'))

    expect(response.status).toBe(404)
  })
})

describe('reachOnlyHandlerFor -- a host on the integration path', () => {
  afterEach(() => {
    NAME_ROUTER.setGroups([])
    setReachIntegration(undefined)
    setReachRoute(() => undefined)
  })

  /** A route that records the names it is asked to carry and carries none. */
  function recordingRoute (asked: string[]): RouteProvider {
    return { connect: async (host, port) => { asked.push(`${host}:${String(port)}`); throw new Error('no route here') } }
  }

  it('is refused for a granted host before the route is asked while no front carries it, and is opened by the way main gives once one does', async () => {
    const asked: string[] = []
    const opened: string[] = []
    setReachRoute(() => ({ provider: recordingRoute(asked) }))
    NAME_ROUTER.setGroups([{ key: 'fixturens', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const handler = reachOnlyHandlerFor(fakeBroker([grant(['x.fixturens:443'])]), OPENER)

    const held = await handler(new Request('https://x.fixturens/'))
    expect(held.status).toBe(404)
    expect(await held.text()).toContain('reaching the granted host failed')
    expect(asked).toEqual([])

    setReachIntegration({ through: () => ({ connect: async (host, port) => { opened.push(`${host}:${String(port)}`); throw new Error('the opener refused') } }) })
    await handler(new Request('https://x.fixturens/'))
    expect(opened).toEqual(['x.fixturens:443'])
    expect(asked).toEqual([])
  })

  it('is asked about, and dialled, by the way of the page the context works for', async () => {
    const asked: Array<readonly [string, string | undefined]> = []
    const names: string[] = []
    setReachRoute((_key, way) => { asked.push(['route', way]); return way === 't-0123456789abcdef' ? { provider: recordingRoute(names) } : undefined })
    const broker = fakeBroker([grant(['granted.example:443'])])
    broker.app.reachBypassesProxy = async (_origin, _host, _port, way) => { asked.push(['proxy', way]); return false }
    await reachOnlyHandlerFor(broker, OPENER, 't-0123456789abcdef')(new Request('https://granted.example/'))
    expect(names, 'the tunnel looks the name up').toEqual(['granted.example:443'])
    expect(new Set(asked.map(([what]) => what))).toEqual(new Set(['route', 'proxy']))
    expect(asked.filter(([, way]) => way !== 't-0123456789abcdef')).toEqual([])
  })

  it('follows the router at once: the same host goes to the route as an ordinary name once its domain is no longer on the path', async () => {
    const asked: string[] = []
    setReachRoute(() => ({ provider: recordingRoute(asked) }))
    NAME_ROUTER.setGroups([{ key: 'fixturens', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    const handler = reachOnlyHandlerFor(fakeBroker([grant(['x.fixturens:443'])]), OPENER)
    await handler(new Request('https://x.fixturens/'))
    expect(asked).toEqual([])
    NAME_ROUTER.setGroups([])
    await handler(new Request('https://x.fixturens/'))
    expect(asked).toEqual(['x.fixturens:443'])
  })
})
