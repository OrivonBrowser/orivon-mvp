// The loopback listeners of the tunnels: one port for each, so the route of a request is the one its connection arrived on (`route-of.ts`). The host's own road keeps the server's own port.

import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:net'
import type { AddressInfo, Server as NetServer, Socket } from 'node:net'
import type { Server } from 'node:https'
import type { TunnelRoute } from '../protocol.js'
import type { ListenerRoutes } from './route-of.js'

/** The port each tunnel listens on (0: one the system chooses), and the ports they came to. */
export type RoutePorts = Readonly<Partial<Record<TunnelRoute, number>>>

/** How long a connection may take to send the key: a front writes it as soon as it connects. */
const KEY_WAIT_MS = 5_000

/**
 * Makes `server` take only a connection that starts with `key`, which the browser's own fronts write before the TLS bytes: any program on this computer can
 * reach a loopback port, and a connection says which route, and so which tunnel, its requests leave by. Every connection the server is handed passes here,
 * its own listener's and each route's. No `key` (a test's host) leaves the server as it is.
 */
export function requireKey (server: Server, key: string | undefined): void {
  if (key === undefined) return
  const expected = Buffer.from(key)
  const take = server.listeners('connection') as Array<(socket: Socket) => void>
  server.removeAllListeners('connection')
  server.on('connection', (socket: Socket) => {
    const refuse = (): void => { socket.destroy() }
    const timer = setTimeout(refuse, KEY_WAIT_MS)
    timer.unref()
    socket.on('error', refuse)
    socket.once('close', () => { clearTimeout(timer) })
    const read = (): void => {
      // Exactly the key is taken off the socket: what follows it stays for the handshake.
      const sent = socket.read(expected.length) as Buffer | null
      if (sent === null) return
      clearTimeout(timer)
      socket.off('readable', read)
      socket.off('error', refuse)
      if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) { refuse(); return }
      for (const listener of take) listener.call(server, socket)
    }
    socket.on('readable', read)
  })
}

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
