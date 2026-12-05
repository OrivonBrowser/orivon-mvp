// An own host that answers a call it was handed for a tunnel goes on with the route its next connection reads. When the entry of its site moves that route, its host is ended, and until it has left
// the hub refuses everything it opens: no socket of the call opens direct.

import { afterEach, describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { endHostsOnMove } from '../../integration-host/host-moves.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { TUNNEL_HOLDS } from '../../integration-host/tunnel-holds.js'
import type { NymSubsystem } from '../../route/nym-subsystem.js'
import { createRouteService } from '../../route/route-service.js'
import { RouteStore } from '../../route/route-store.js'
import type { SubsystemContext } from '../../registry.js'
import { ownRouteOnly } from '../hosted-providers.js'
import { createIntegrationProvider } from '../integration-provider.js'

const SITE = 'https://egress.example'
const HOST = integrationPrincipal(SITE, 'egress') ?? ('' as Principal)
const FAKE_NYM: NymSubsystem = { ensure: async () => ({ port: 1, secret: 's' }), endpoint: () => undefined, state: () => ({ state: 'off' }), onChange: () => () => {}, test: async () => ({ ok: true, ms: 1 }), tunnels: () => ({ connecting: 0, ready: 0 }), processInfo: () => undefined, setEnabled: () => {}, setPrivacy: () => {}, stop: () => {} }
const never = new AbortController().signal
const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

afterEach(() => { TUNNEL_HOLDS.clear(HOST) })

/**
 * A site on nym by an entry of its own, an integration it offers whose host answers a call that serves it, and the integration host ending hosts when the route moves. `asleep`: no host runs, and a call
 * waits in the pool's turn for one until `start` is called; the host that comes answers whatever it is handed.
 */
function world (entry: 'nym' | 'none' = 'nym', options: { readonly asleep?: true } = {}) {
  const store = new RouteStore(null)
  if (entry === 'nym') store.setEntry(SITE, 'nym')
  const routes = createRouteService({
    store, savedProxy: '127.0.0.1:9050', savedKind: 'nym', savedEverywhere: false, nym: FAKE_NYM,
    integrationBroker: () => ({ revokeIntegrations: async () => {} }),
    electron: { isApp: () => false, broker: () => undefined, sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} }
  })
  const slept: string[] = []
  const restarted: string[] = []
  const calls: Array<{ readonly end: (error: Error) => void }> = []
  const asked: string[] = []
  let start: () => void = () => {}
  const started = new Promise<void>((resolve) => { start = resolve })
  const channel = { call: async () => { asked.push('call'); return options.asleep === true ? 'answered' : await new Promise<unknown>((_resolve, reject) => { calls.push({ end: reject }) }) } } as unknown as IntegrationChannel
  endHostsOnMove({
    pool: { reading: () => ({ hosts: options.asleep === true ? [] : [{ principal: HOST, kind: 'page', background: false, source: 'on-the-fly', state: 'live' }] }), sleepAtOnce: async (principal) => { slept.push(principal); for (const call of calls.splice(0)) call.end(fail('unavailable', 'the host is gone')) } },
    holds: TUNNEL_HOLDS, onMoved: routes.onHostsMoved, restart: async (principal) => { restarted.push(principal) }, log: () => {}
  })
  const ctx = { routes } as unknown as SubsystemContext
  const provider = createIntegrationProvider({
    principal: HOST, name: 'EGRESS', where: 'a hidden page of egress.example', codes: ['NAMES_0_1'],
    channelFor: async () => { if (options.asleep === true) await started; return channel },
    partiesOf: () => ({ caller: HOST }),
    registry: { checkResult: () => ({ ok: true }), lookup: () => null } as never,
    strike: () => {},
    ...ownRouteOnly(ctx, HOST, () => false, () => {})
  })
  const call = async (): Promise<unknown> => await provider.call('NAMES_0_1', 'resolve', ['x'], { depth: 1, deadlineAt: Number.MAX_SAFE_INTEGER, signal: never } as never)
  return { routes, store, slept, restarted, call, asked, start }
}

describe('a site\'s own host that answers a call in the tunnel its site\'s entry names', () => {
  it('is ended when the entry is set to off, the call ends unavailable, and no socket opens direct while it is ending', async () => {
    const { routes, store, slept, restarted, call } = world()
    expect(routes.hub.hostKindOf(HOST), 'the host leaves by nym').toBe('nym')
    const answering = call().then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await later()
    expect(TUNNEL_HOLDS.holding(HOST), 'the host holds a call it was handed for nym').toBe(true)

    store.setEntry(SITE, 'off')

    expect(routes.hub.hostKindOf(HOST), 'its next connection would read the new route, which is direct').toBeUndefined()
    const held = routes.hub.routeFor(HOST)
    expect(held, 'but the hub gives it a route that connects to nothing').toBeDefined()
    await expect(held?.provider.connect('x.test', 443, never)).rejects.toThrow(/being ended/)
    expect(await answering).toBe('unavailable')
    expect(slept).toEqual([HOST])
    await later()
    expect(routes.hub.routeFor(HOST), 'once the host has left, the route is the entry\'s').toBeUndefined()
    expect(restarted).toEqual([HOST])
    expect(TUNNEL_HOLDS.holding(HOST)).toBe(false)
  })

  it('ends a call that still waits for its host to start, when the entry is set to off: the host that comes up is not handed it, and nothing is sent', async () => {
    const { store, slept, call, asked, start } = world('nym', { asleep: true })
    const answering = call().then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await later()
    expect(TUNNEL_HOLDS.holding(HOST), 'the call is held while it waits for the host').toBe(true)

    store.setEntry(SITE, 'off')
    start()

    expect(await answering).toBe('unavailable')
    expect(asked, 'the host was not asked').toEqual([])
    expect(slept, 'no host ran, so none was put to sleep').toEqual([])
    expect(TUNNEL_HOLDS.holding(HOST), 'and the call no longer counts').toBe(false)
  })

  it('does not end a call that waits for its host when the move names another site\'s host', async () => {
    const { store, call, asked, start } = world('nym', { asleep: true })
    const answering = call().then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await later()
    store.setEntry('https://other.example', 'off')
    start()
    expect(await answering).toBe('answered')
    expect(asked).toEqual(['call'])
  })

  it('keeps running when its call has ended: nothing it opens next is a call\'s, and its sockets are the broker\'s to end', async () => {
    const { store, slept, call } = world()
    const answering = call().then(() => 'answered', (error: { code?: string }) => error.code ?? 'failed')
    await later()
    store.setEntry(SITE, 'off')
    await answering
    slept.length = 0

    store.setEntry(SITE, 'nym')
    await later()
    expect(slept, 'it holds no call now').toEqual([])
  })

  it('is not ended for a call that serves no tunnel: a site on no entry, whose host leaves directly', async () => {
    const { store, slept, call } = world('none')
    const answering = call()
    await later()
    expect(TUNNEL_HOLDS.holding(HOST)).toBe(false)
    store.setEntry(SITE, 'nym')
    expect(slept).toEqual([])
    answering.catch(() => {})
  })
})
