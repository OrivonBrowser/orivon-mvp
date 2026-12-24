// What both the page (node-net-chosen-entry.ts) and its `worker_threads` thread run: a connection, plain or TLS,
// that the program cuts with `resetAndDestroy()` once the other side has spoken.

import * as net from 'net'
import * as tls from 'tls'

export type Kind = 'tcp' | 'tls'

export async function reset (kind: Kind, port: number): Promise<string> {
  return await new Promise((resolve) => {
    const socket: net.Socket = kind === 'tcp'
      ? net.connect({ port, host: '127.0.0.1' })
      : tls.connect({ port, host: '127.0.0.1', servername: 'localhost', rejectUnauthorized: false })
    socket.once('data', () => { socket.resetAndDestroy() })
    socket.once('close', () => { resolve('closed') })
    socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  })
}
