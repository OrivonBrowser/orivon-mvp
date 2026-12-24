// A connection cut in the turn after its own side ended. libuv refuses to reset a socket whose shutdown is under way, and
// Node then lets go of the handle without closing it: nothing would ever end that socket, and the handle table, which has
// already let go of it too, would not count it.

import { connect, createServer, type Server, type Socket } from 'node:net'
import { connect as tlsConnect, createServer as createTlsServer } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { destroySecureSocket, destroySocket } from '../node-adapters.js'
import { generateSelfSignedFixture } from './tls-adapter.test-helpers.js'

const closing: Array<() => void> = []
afterEach(() => { for (const close of closing.splice(0)) close() })

/** A server that keeps its own side open, so that only this side's teardown can close the socket under test. */
async function portOf (server: Server): Promise<number> {
  closing.push(() => { server.close() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as { port: number }).port
}

const keep = (socket: Socket): void => { closing.push(() => { socket.destroy() }); socket.on('error', () => {}); socket.resume() }

/** How `raw`, the socket that owns the system's handle, went: closed, or an error with the handle lost. */
function fate (raw: Socket): Promise<string> {
  return new Promise((resolve) => {
    raw.once('close', () => { resolve('closed') })
    raw.once('error', (error: NodeJS.ErrnoException) => { resolve(`${String(error.code)} ${String(error.syscall)}`) })
  })
}

describe.each(['aborted', 'revoked'] as const)("a connection that is '%s' right after its own side ended", (reason) => {
  it('is closed', async () => {
    const socket = connect(await portOf(createServer({ allowHalfOpen: true }, keep)), '127.0.0.1')
    await new Promise<void>((resolve) => { socket.once('connect', resolve) })
    const went = fate(socket)
    socket.end()
    await destroySocket(socket, reason)
    expect(await went).toBe('closed')
  }, 15_000)

  it('is closed when it is a secure one', async () => {
    const { cert, key } = generateSelfSignedFixture()
    const raw = connect(await portOf(createTlsServer({ cert, key, allowHalfOpen: true }, keep)), '127.0.0.1')
    await new Promise<void>((resolve) => { raw.once('connect', resolve) })
    const secure = tlsConnect({ socket: raw, rejectUnauthorized: false })
    secure.on('error', () => {})
    await new Promise<void>((resolve) => { secure.once('secureConnect', resolve) })
    const went = fate(raw)
    secure.end()
    await destroySecureSocket(raw, secure, reason)
    expect(await went).toBe('closed')
  }, 15_000)
})
