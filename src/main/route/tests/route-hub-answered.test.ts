// An integration's host dials through its route's provider with no front between, so the first byte of what it is answered is seen at the provider: it answers the latch of the
// tunnel the host runs on, never for a connection that only opened, one that failed, or one to this computer.

import { connect as netConnect, createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { createRouteHub } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import { RouteStore } from '../route-store.js'
import { noteTunnelAnswered, onTunnelAnswered, onTunnelForgotten, resetTunnelsAnswered, tunnelsAnswered } from '../tunnel-answered.js'
import type { AnsweredRoute } from '../../../protocols/verifier-host/protocol.js'

const SITE = 'https://node.example'
const NODE = 'integration:https://node.example#btc'
const NYM_TARGET: RouteTarget = { host: 'nym.invalid', port: 0 }
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
const servers: Server[] = []
const sockets: Socket[] = []
beforeEach(() => { resetTunnelsAnswered() })
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.dispose()
  for (const socket of sockets.splice(0)) socket.destroy()
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  resetTunnelsAnswered()
})

/** A target that answers `hello` to whatever it is sent, and one that answers nothing. */
async function target (answers: boolean): Promise<number> {
  const server = createTcpServer((socket) => { socket.on('error', () => {}); socket.on('data', () => { if (answers) socket.write('hello') }) })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

/** The hub, whose providers open a connection to `port` for any name, and come back paused as a provider's do. */
function setup (port: () => number | undefined, extra: Partial<RouteHubOptions> = {}) {
  const store = new RouteStore(null)
  const hub = createRouteHub({
    store,
    targetOf: (kind) => kind === 'nym' ? NYM_TARGET : PROXY,
    defaultKind: () => 'socks5',
    providerFor: () => ({
      connect: async () => await new Promise((resolve, reject) => {
        const open = port()
        if (open === undefined) { reject(new Error('the tunnel is down')); return }
        const socket = netConnect({ host: '127.0.0.1', port: open })
        sockets.push(socket)
        socket.once('connect', () => { socket.pause(); resolve(socket) })
        socket.once('error', reject)
      })
    }) satisfies RouteProvider,
    ...extra
  })
  hubs.push(hub)
  return { store, hub }
}

const dial = async (hub: RouteHub, via: ReturnType<RouteHub['routeVia']>, host: string): Promise<Socket> => {
  const route = via(NODE)
  if (route === undefined) throw new Error('the instance has no route')
  return await route.provider.connect(host, 443, new AbortController().signal)
}
const nextData = async (socket: Socket): Promise<string> => await new Promise((resolve) => { socket.once('data', (chunk) => { resolve(chunk.toString()) }); socket.resume() })

describe('an instance on a tunnel\'s route', () => {
  it('answers the tunnel it runs on with the first byte of what it is answered, and not before', async () => {
    const heard = vi.fn()
    onTunnelAnswered(heard)
    const open = await target(true)
    const fixed = setup(() => open)
    const socket = await dial(fixed.hub, fixed.hub.routeVia('nym'), 'example.test')
    expect(tunnelsAnswered()).toEqual([])
    socket.write('ping')
    expect(await nextData(socket)).toBe('hello')
    expect(tunnelsAnswered()).toEqual(['nym'])
    expect(heard).toHaveBeenCalledTimes(1)
    expect(heard).toHaveBeenCalledWith('nym')
  })

  it('answers nobody for a connection that only opened, one that failed, and one to this computer', async () => {
    const quiet = await target(false)
    const talking = await target(true)
    const opened = setup(() => quiet)
    const socket = await dial(opened.hub, opened.hub.routeVia('nym'), 'example.test')
    socket.write('ping')
    await new Promise((resolve) => setTimeout(resolve, 50))
    const failed = setup(() => undefined)
    await expect(dial(failed.hub, failed.hub.routeVia('nym'), 'example.test')).rejects.toThrow('the tunnel is down')
    const local = setup(() => talking)
    for (const host of ['127.0.0.1', 'localhost']) {
      const near = await dial(local.hub, local.hub.routeVia('nym'), host)
      near.write('ping')
      expect(await nextData(near)).toBe('hello')
    }
    expect(tunnelsAnswered()).toEqual([])
  })

  it('hands the stream over paused, so the bytes read before the consumer reads are still there', async () => {
    const open = await target(true)
    const { hub } = setup(() => open)
    const socket = await dial(hub, hub.routeVia('nym'), 'example.test')
    socket.write('ping')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(socket.isPaused()).toBe(true)
    expect(await nextData(socket)).toBe('hello')
  })

  it('answers the whole browser\'s tunnel too while the whole browser is on the tunnel the instance runs on, and no other', async () => {
    const open = await target(true)
    const on = setup(() => open, { everywhere: () => true, defaultKind: () => 'nym' })
    const socket = await dial(on.hub, on.hub.routeVia('nym'), 'example.test')
    socket.write('ping')
    await nextData(socket)
    expect(tunnelsAnswered()).toEqual(['nym', 'browser'])
    resetTunnelsAnswered()
    const other = setup(() => open, { everywhere: () => true, defaultKind: () => 'nym' })
    const apart = await dial(other.hub, other.hub.routeVia('socks5'), 'example.test')
    apart.write('ping')
    await nextData(apart)
    expect(tunnelsAnswered()).toEqual(['socks5'])
  })

  it('answers the tunnel the integration\'s own host follows from its site, with the same rule', async () => {
    const open = await target(true)
    const { hub, store } = setup(() => open)
    store.setEntry(SITE, 'nym')
    const route = hub.routeFor(NODE)
    expect(route).toBeDefined()
    const socket = await route!.provider.connect('example.test', 443, new AbortController().signal)
    socket.write('ping')
    await nextData(socket)
    expect(tunnelsAnswered()).toEqual(['nym'])
  })
})

describe('what answered through a tunnel is forgotten when what carries it changes', () => {
  /** The routes forgotten while `change` runs, with every route that had answered before it. */
  function forgottenBy (options: Partial<RouteHubOptions>, change: (hub: RouteHub) => void): AnsweredRoute[] {
    const forgotten: AnsweredRoute[] = []
    const stop = onTunnelForgotten((route) => { forgotten.push(route) })
    const { hub } = setup(() => undefined, options)
    for (const route of ['nym', 'socks5', 'integration', 'browser'] as const) noteTunnelAnswered(route)
    change(hub)
    stop()
    return forgotten
  }

  it('forgets the proxy\'s route when its address changed, so a host that starts is not told it answered, and nothing else', () => {
    const forgotten = forgottenBy({ activeTunnelPrincipal: () => 'integration:https://tunnel.example#t' }, (hub) => { hub.addressChanged() })
    expect(forgotten).toEqual(['socks5'])
    expect(tunnelsAnswered()).toEqual(['nym', 'integration', 'browser'])
  })

  it('forgets the whole browser\'s route with the proxy\'s while the whole browser is on the proxy, and the third-party tunnel\'s while the proxy stands in for it', () => {
    expect(forgottenBy({ everywhere: () => true, defaultKind: () => 'socks5' }, (hub) => { hub.addressChanged() }).sort()).toEqual(['browser', 'integration', 'socks5'])
    expect(tunnelsAnswered()).toEqual(['nym'])
  })

  it('forgets the third-party tunnel\'s route when the active tunnel integration changed, and the whole browser\'s only while it is on that tunnel', () => {
    expect(forgottenBy({}, (hub) => { hub.integrationChanged() })).toEqual(['integration'])
    resetTunnelsAnswered()
    expect(forgottenBy({ everywhere: () => true, defaultKind: () => 'integration', activeTunnelPrincipal: () => 'integration:https://tunnel.example#t' }, (hub) => { hub.integrationChanged() })).toEqual(['integration', 'browser'])
  })

  it('forgets the routes the tunnel carries when what carries it moved, whichever tunnel it is: its own, the third-party tunnel\'s while it stands in for it, and the whole browser\'s while it is on it', () => {
    expect(forgottenBy({}, (hub) => { hub.carrierMoved('nym') })).toEqual(['nym'])
    expect(tunnelsAnswered()).toEqual(['socks5', 'integration', 'browser'])
    resetTunnelsAnswered()
    expect(forgottenBy({ everywhere: () => true, defaultKind: () => 'nym' }, (hub) => { hub.carrierMoved('nym') }).sort()).toEqual(['browser', 'integration', 'nym'])
    resetTunnelsAnswered()
    expect(forgottenBy({}, (hub) => { hub.carrierMoved('socks5') }).sort()).toEqual(['integration', 'socks5'])
  })

  it('forgets the whole browser\'s route when the tunnel it is on, or whether it is on one, changed', () => {
    let everywhere = false
    let kind: 'nym' | 'socks5' = 'nym'
    const options = { everywhere: () => everywhere, defaultKind: () => kind } satisfies Partial<RouteHubOptions>
    expect(forgottenBy(options, (hub) => { kind = 'socks5'; hub.defaultKindChanged('nym') })).toContain('browser')
    resetTunnelsAnswered()
    expect(forgottenBy(options, (hub) => { everywhere = true; hub.everywhereChanged(false) })).toEqual(['browser'])
    resetTunnelsAnswered()
    expect(forgottenBy(options, (hub) => { hub.everywhereChanged(true) })).toEqual([])
  })
})
