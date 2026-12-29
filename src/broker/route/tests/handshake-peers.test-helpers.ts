// The far ends a TLS stream over an open connection meets, for every place that hands such a stream to a request: a server
// that answers before this thread's next tick, one that never answers, one that ends the connection, and one that resets it.

import { connect as netConnect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import type * as tls from 'node:tls'
import { Worker } from 'node:worker_threads'
import type { TlsFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'

/** Long enough for a server on another thread to answer while this one is held. */
const HELD_MS = 25

const SERVER = `
const { parentPort, workerData } = require('node:worker_threads')
const server = require('node:https').createServer(workerData, (request, response) => {
  const chunks = []
  request.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
    const type = request.headers['content-type'] ?? 'text/plain'
    if (request.url === '/last') response.setHeader('connection', 'close')
    response.writeHead(200, { 'content-type': type }).end(chunks.length > 0 ? Buffer.concat(chunks) : 'answered')
  })
})
server.listen(0, '127.0.0.1', () => { parentPort.postMessage(server.address().port) })
`

/**
 * `node:tls` whose `connect` holds this thread for a moment once the handshake's first bytes are sent, as a busy main
 * process does. A server on another thread has answered by the next tick, every time: for `vi.mock('node:tls', ...)`.
 */
export function heldAfterConnect (real: typeof tls): typeof tls {
  const connect = (options: tls.ConnectionOptions): tls.TLSSocket => {
    const socket = real.connect(options)
    // After the tick in which Node sends the hello, and before any a caller schedules from here on.
    process.nextTick(() => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, HELD_MS) })
    return socket
  }
  return { ...real, connect: connect as typeof tls.connect }
}

export interface Peer {
  readonly port: number
  readonly close: () => Promise<void>
}

/** An HTTPS server on a thread of its own: it answers with the body it was sent, under its content type, or `answered`, and closes the connection after `/last`. */
export async function answeringPeer (fixture: TlsFixture): Promise<Peer> {
  const worker = new Worker(SERVER, { eval: true, workerData: { key: fixture.leafKey, cert: fixture.leafCert } })
  const port = await new Promise<number>((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject) })
  return { port, close: async () => { await worker.terminate() } }
}

export interface MutePeer extends Peer {
  /** The connections it holds now. */
  readonly held: () => number
}

/** A server that never says a word of TLS: it stays silent, or ends or resets the connection at the first bytes. */
export async function mutePeer (does: 'nothing' | 'end' | 'reset'): Promise<MutePeer> {
  const sockets = new Set<Socket>()
  const server: Server = createServer((socket) => {
    sockets.add(socket)
    socket.on('error', () => {}).on('close', () => { sockets.delete(socket) })
    socket.on('data', () => { if (does === 'end') socket.end(); if (does === 'reset') socket.resetAndDestroy() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    held: () => sockets.size,
    close: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}

/** A connection to `port` as a route hands one over: open, and paused. */
export async function openTo (port: number): Promise<Socket> {
  return await new Promise((resolve, reject) => {
    const socket = netConnect({ host: '127.0.0.1', port })
    socket.once('connect', () => { socket.pause(); resolve(socket) })
    socket.once('error', reject)
  })
}
