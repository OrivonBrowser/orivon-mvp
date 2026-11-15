// The route the broker hands an app's names to: it carries every name but one on the integration path.

import { Socket } from 'node:net'
import { describe, expect, it } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { withoutIntegrationNames } from '../integration-names.js'

const router = new NameRouter()
router.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
const pathOf = (host: string) => router.pathOf(host)
const signal = new AbortController().signal

function provider (calls: string[], extra: Partial<RouteProvider> = {}): RouteProvider {
  return { connect: async (host, port) => { calls.push(`connect ${host}:${String(port)}`); return new Socket() }, ...extra }
}

describe('a route that carries names', () => {
  it('connects an ordinary name and an address, and refuses a name on the path in the words of a name that does not resolve, before the route is asked', async () => {
    const calls: string[] = []
    const route = withoutIntegrationNames(() => ({ provider: provider(calls) }), pathOf)('app')?.provider
    await route?.connect('shop.example', 443, signal)
    await route?.connect('93.184.216.34', 443, signal)
    await expect(route?.connect('shop.foo', 443, signal)).rejects.toMatchObject({ code: 'unreachable', message: 'could not resolve shop.foo' })
    await expect(route?.connect('SHOP.FOO.', 443, signal)).rejects.toMatchObject({ code: 'unreachable' })
    expect(calls).toEqual(['connect shop.example:443', 'connect 93.184.216.34:443'])
  })

  it('resolves an ordinary name through the route\'s own resolver and refuses a name on the path without asking it', async () => {
    const calls: string[] = []
    const route = withoutIntegrationNames(() => ({ provider: provider(calls, { resolve: async (host) => { calls.push(`resolve ${host}`); return [] } }) }), pathOf)('app')?.provider
    await route?.resolve?.('shop.example', signal)
    await expect(route?.resolve?.('shop.foo', signal)).rejects.toMatchObject({ code: 'unreachable' })
    expect(calls).toEqual(['resolve shop.example'])
  })

  it('sends a datagram that names an ordinary host and refuses one that names a host on the path, without sending it', async () => {
    const sent: string[] = []
    const base = provider([], { udp: async () => ({ send: async (datagram) => { sent.push(datagram.host) }, onDatagram: () => {}, onClose: () => {}, close: async () => {} }) })
    const channel = await withoutIntegrationNames(() => ({ provider: base }), pathOf)('app')?.provider.udp?.(signal)
    await channel?.send({ host: 'shop.example', port: 53, data: new Uint8Array(1) })
    await expect(channel?.send({ host: 'shop.foo', port: 53, data: new Uint8Array(1) })).rejects.toMatchObject({ code: 'unreachable' })
    expect(sent).toEqual(['shop.example'])
  })

  it('has what the route has and no more: no resolver or datagram channel is made up, and the dial budget is kept', () => {
    const route = withoutIntegrationNames(() => ({ provider: provider([], { dialBudgetMs: 90_000 }) }), pathOf)('app')?.provider
    expect(route?.dialBudgetMs).toBe(90_000)
    expect(route?.resolve).toBeUndefined()
    expect(route?.udp).toBeUndefined()
  })

  it('is no route where the app has none, and reads the route anew on every call', () => {
    let current: RouteProvider | undefined
    const routeFor = withoutIntegrationNames(() => current === undefined ? undefined : { provider: current }, pathOf)
    expect(routeFor('app')).toBeUndefined()
    current = provider([])
    expect(routeFor('app')).toBeDefined()
    current = undefined
    expect(routeFor('app')).toBeUndefined()
  })
})
