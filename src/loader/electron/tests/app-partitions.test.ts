import { describe, expect, it } from 'vitest'
import type { Session } from 'electron'
import type { AppRequestHandler } from '../../serve/serve.js'

// An origin whose partition answers from the verifier before its pin: a partition of its own, not yet served from
// a pin, replaced in place when the pin lands, and retired when it turns out bad.

function fakeSession (): Session & { calls: { unhandle: string[], handle: string[] }, handlers: Map<string, AppRequestHandler> } {
  const handled = new Set<string>()
  const calls = { unhandle: [] as string[], handle: [] as string[] }
  const handlers = new Map<string, AppRequestHandler>()
  return {
    protocol: {
      isProtocolHandled: (scheme: string) => handled.has(scheme),
      unhandle: (scheme: string) => { handled.delete(scheme); calls.unhandle.push(scheme) },
      handle: (scheme: string, handler: AppRequestHandler) => { handled.add(scheme); calls.handle.push(scheme); handlers.set(scheme, handler) }
    },
    calls,
    handlers
  } as unknown as Session & { calls: { unhandle: string[], handle: string[] }, handlers: Map<string, AppRequestHandler> }
}

describe('an origin served from the verifier before its pin', () => {
  it('has a partition of its own as soon as its handler is registered, yet is not served from a pin', async () => {
    const { registerAppOrigin, isOriginServedFromCacheSync, isOriginPinnedSync } = await import('../serve.js')
    const session = fakeSession()
    registerAppOrigin(session, 'https://live.example', async () => new Response(null), 'verifier')
    expect(isOriginServedFromCacheSync('https://live.example')).toBe(true)
    expect(isOriginPinnedSync('https://live.example')).toBe(false)
  })

  it('is served from a pin once the pin\'s handler replaces it in place', async () => {
    const { registerAppOrigin, isOriginPinnedSync } = await import('../serve.js')
    const session = fakeSession()
    registerAppOrigin(session, 'https://pinning.example', async () => new Response(null), 'verifier')
    registerAppOrigin(session, 'https://pinning.example', async () => new Response(null))
    expect(session.calls.unhandle).toEqual(['https'])
    expect(isOriginPinnedSync('https://pinning.example')).toBe(true)
  })

  it('leaves the shared session to a retired origin, and answers nothing from its partition', async () => {
    const { registerAppOrigin, retireAppOrigin, isOriginServedFromCacheSync } = await import('../serve.js')
    const session = fakeSession()
    registerAppOrigin(session, 'https://ended.example', async () => new Response('the app'), 'verifier')
    retireAppOrigin(session, 'https://ended.example')
    expect(isOriginServedFromCacheSync('https://ended.example')).toBe(false)
    // A page or worker still alive in that partition is answered with a refusal, never with the network.
    expect(session.calls.unhandle).toEqual(['https'])
    expect(session.calls.handle).toEqual(['https', 'https'])
    const answer = await session.handlers.get('https')!(new Request('https://ended.example/app.js'))
    expect(answer.status).toBe(404)
    expect(await answer.text()).not.toContain('the app')
  })

  it('is served again, in place of the refusal, when the origin is consented anew', async () => {
    const { registerAppOrigin, retireAppOrigin, isOriginServedFromCacheSync } = await import('../serve.js')
    const session = fakeSession()
    registerAppOrigin(session, 'https://again.example', async () => new Response('first'), 'verifier')
    retireAppOrigin(session, 'https://again.example')
    registerAppOrigin(session, 'https://again.example', async () => new Response('second'), 'verifier')
    expect(isOriginServedFromCacheSync('https://again.example')).toBe(true)
    expect(await (await session.handlers.get('https')!(new Request('https://again.example/'))).text()).toBe('second')
  })
})

describe('what an app\'s session needs before it is served', () => {
  it('hands a preparer the build the app is served from, when there is one', async () => {
    const { beforeAppSessionServes, prepareAppSession } = await import('../serve.js')
    const builds: Array<string | undefined> = []
    beforeAppSessionServes(async (_given, origin, _where, build) => { if (origin === 'https://built.example') builds.push(build) })
    await prepareAppSession(fakeSession(), 'https://built.example', 'pin', 'bundle-hash')
    await prepareAppSession(fakeSession(), 'https://built.example', 'verifier')
    expect(builds).toEqual(['bundle-hash', undefined])
  })

  it('runs every preparer in order with the session and the origin, and passes a failure on', async () => {
    const { beforeAppSessionServes, prepareAppSession } = await import('../serve.js')
    const session = fakeSession()
    const seen: string[] = []
    const from: string[] = []
    beforeAppSessionServes(async (given, origin, where) => { seen.push(`first ${origin} ${String(given === session)}`); from.push(where); await Promise.resolve() })
    beforeAppSessionServes(async () => { seen.push('second') })

    await prepareAppSession(session, 'https://prepared.example')
    expect(seen).toEqual(['first https://prepared.example true', 'second'])

    // A preparer is told whether the app is served from its pin (the default) or live from the verifier.
    await prepareAppSession(session, 'https://prepared.example', 'verifier')
    expect(from).toEqual(['pin', 'verifier'])

    beforeAppSessionServes(async () => { throw new Error('could not point the session at its route') })
    await expect(prepareAppSession(session, 'https://prepared.example')).rejects.toThrow('could not point')
  })

  it('tells the listeners of a served app which origin it was and where it is served from, in the order they were added', async () => {
    const { afterAppSessionServes, notifyAppSessionServed } = await import('../app-partitions.js')
    const told: string[] = []
    afterAppSessionServes((origin, from) => { told.push(`first ${origin} ${from}`) })
    afterAppSessionServes((origin, from) => { told.push(`second ${origin} ${from}`) })
    notifyAppSessionServed('https://told.example', 'pin')
    expect(told).toEqual(['first https://told.example pin', 'second https://told.example pin'])
  })

  it('lets one listener fail without keeping the others from hearing', async () => {
    const { afterAppSessionServes, notifyAppSessionServed } = await import('../app-partitions.js')
    const told: string[] = []
    const noise = (await import('vitest')).vi.spyOn(console, 'error').mockImplementation(() => {})
    afterAppSessionServes((origin) => { if (origin === 'https://failing.example') throw new Error('listener failed') })
    afterAppSessionServes((origin) => { told.push(origin) })
    notifyAppSessionServed('https://failing.example', 'verifier')
    expect(told).toEqual(['https://failing.example'])
    noise.mockRestore()
  })

  it('leaves an origin that a newer serving has taken as that one made it, whether its session could be prepared or not', async () => {
    const { prepareAppSessionOrStop, registerAppOrigin, servingHandlerFor, beforeAppSessionServes } = await import('../app-partitions.js')
    const origin = 'https://newer.example'
    const session = fakeSession()
    const noise = (await import('vitest')).vi.spyOn(console, 'error').mockImplementation(() => {})
    let ready = true
    beforeAppSessionServes(async (_session, asked) => { if (asked === origin && !ready) throw new Error('not ready') })
    registerAppOrigin(session, origin, async () => new Response('newer'))
    const newer = servingHandlerFor(origin)
    let served = false
    for (ready of [true, false]) await prepareAppSessionOrStop(session, origin, 'pin', () => { served = true }, { left: () => true })
    expect(served).toBe(false)
    expect(servingHandlerFor(origin)).toBe(newer)
    noise.mockRestore()
  })
})
