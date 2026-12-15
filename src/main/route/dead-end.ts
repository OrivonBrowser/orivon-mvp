// The place a session is pointed at to stop it: a listener on a loopback port that Orivon holds, which accepts a
// connection and closes it, so a request there fails at once and nothing else on this computer is ever shown a destination
// name. Electron-free; README.md says when a session is stopped.

import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { nodePort } from '../verifier/loopback-port.js'

export interface DeadEnd {
  readonly port: number
  close: () => Promise<void>
}

/** Listens on `port`, or on any free one. */
export async function startDeadEnd (port = 0): Promise<DeadEnd> {
  const server: Server = createServer((socket) => {
    socket.on('error', () => {})
    socket.destroy()
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve() })
  })
  // A later error on a listener nobody reads from must not end the browser.
  server.on('error', (error) => { console.error('[route] the dead end failed:', error) })
  server.unref()
  return {
    port: (server.address() as AddressInfo).port,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }
  }
}

/** The dead end the sessions are pointed at where the launch's is not used: on a port the broker's own-port check and the web-request gate both hold, or on any free one when that port cannot be bound. */
export async function startSessionsDeadEnd (): Promise<DeadEnd> {
  return await startDeadEnd(nodePort('sessions-dead-end')).catch(async () => await startDeadEnd())
}
