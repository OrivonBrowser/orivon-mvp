// The real path of the wait for a tunnel when an integration's instance dials through a tunnel's route: the route hub's route for the instance (`routeVia`), the first byte
// back through it, main's feed to the host, and the latch of that tunnel the host's load is waiting on.

import { connect as netConnect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createRouteHub } from '../../route/route-hub.js'
import type { RouteHub } from '../../route/route-hub.js'
import { RouteStore } from '../../route/route-store.js'
import { resetTunnelsAnswered } from '../../route/tunnel-answered.js'
import { TunnelLatch, inLoad } from '../../../protocols/verifier-host/tunnel-latch.js'
import type { AnsweredRoute, ToHost } from '../../../protocols/verifier-host/protocol.js'
import { followAddressFeeds } from '../address-feeds.js'

const NODE = 'integration:https://node.example#btc'
const hubs: RouteHub[] = []
const open: Array<Server | Socket> = []
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.dispose()
  for (const each of open.splice(0)) { if ('destroy' in each) each.destroy(); else each.close() }
  resetTunnelsAnswered()
})

describe('an integration\'s instance on a tunnel\'s route, to the load that waits on that tunnel', () => {
  it('answers the latch of that tunnel when the first byte comes back, and the latch of no other tunnel', async () => {
    const server = createServer((socket) => { socket.on('error', () => {}); socket.on('data', () => { socket.write('hello') }) })
    open.push(server)
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as AddressInfo).port
    const hub = createRouteHub({
      store: new RouteStore(null),
      targetOf: () => ({ host: 'tunnel.invalid', port: 0 }),
      defaultKind: () => 'socks5',
      providerFor: () => ({
        connect: async () => await new Promise((resolve, reject) => {
          const socket = netConnect({ host: '127.0.0.1', port })
          open.push(socket)
          socket.once('connect', () => { socket.pause(); resolve(socket) })
          socket.once('error', reject)
        })
      })
    })
    hubs.push(hub)
    // The host's side, as `entry.ts` and `service.ts` play it: each route has its latch, and main's word answers it.
    const latches: Record<AnsweredRoute, TunnelLatch> = { nym: new TunnelLatch(), socks5: new TunnelLatch(), integration: new TunnelLatch(), browser: new TunnelLatch() }
    const load = {}
    const told: string[] = []
    latches.nym!.watch(load, { asked: () => { told.push('asked') }, answered: () => { told.push('answered') } })
    followAddressFeeds((message: ToHost) => { if (message.type === 'tunnel-answered') latches[message.route]!.answeredThrough() })
    await inLoad(load, async () => await latches.nym!.carrying(async () => {
      const route = hub.routeVia('nym')(NODE)
      const socket = await route!.provider.connect('example.test', 443, new AbortController().signal)
      expect(latches.nym!.hasAnswered()).toBe(false)
      socket.write('ping')
      await new Promise<void>((resolve) => { socket.once('data', () => { resolve() }); socket.resume() })
    }))
    expect(told).toEqual(['asked', 'answered'])
    expect(latches.nym!.hasAnswered()).toBe(true)
    expect(latches.socks5!.hasAnswered()).toBe(false)
    expect(latches.browser!.hasAnswered()).toBe(false)
  })
})
