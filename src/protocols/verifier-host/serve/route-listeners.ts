// The loopback listeners of the tunnels: one port for each, so the route of a request is the one its connection arrived on (`route-of.ts`). The host's own road keeps the server's own port.

import { createServer } from 'node:net'
import type { AddressInfo, Server as NetServer } from 'node:net'
import type { Server } from 'node:https'
import type { TunnelRoute } from '../protocol.js'
import type { ListenerRoutes } from './route-of.js'

/** The port each tunnel listens on (0: one the system chooses), and the ports they came to. */
export type RoutePorts = Readonly<Partial<Record<TunnelRoute, number>>>

/** Listens on loopback for a connection of each tunnel in `ports`, hands each connection it accepts to `server` as the server's own listener would, and says in `listeners` which route each port is. */
export async function listenOnRoutes (server: Server, listeners: ListenerRoutes, ports: RoutePorts | undefined): Promise<RoutePorts> {
  const gates: NetServer[] = []
  const bound: Partial<Record<TunnelRoute, number>> = {}
  const closeAll = (): void => { for (const gate of gates.splice(0)) gate.close() }
  try {
    for (const [route, wanted] of Object.entries(ports ?? {}) as Array<[TunnelRoute, number]>) {
      const gate = createServer((socket) => { server.emit('connection', socket) })
      gates.push(gate)
      await new Promise<void>((resolve, reject) => {
        gate.once('error', reject)
        gate.listen(wanted, '127.0.0.1', () => {
          gate.off('error', reject)
          resolve()
        })
      })
      const port = (gate.address() as AddressInfo).port
      listeners.bind(port, route)
      bound[route] = port
    }
  } catch (error) {
    closeAll()
    throw error
  }
  server.once('close', closeAll)
  return bound
}
