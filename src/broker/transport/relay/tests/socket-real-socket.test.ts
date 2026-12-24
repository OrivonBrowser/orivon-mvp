// createSocketRelay against a real local TCP server and a real dialTcp()/
// ../../../adapters/socket-streams.ts socket: proves that a clean end in
// both directions is actually observed on a real socket (the peer's FIN
// ends the readable, the app's write-end issues ours) and releases the
// handle, which the synthetic streams in transport/relay/tests/socket.test.ts
// can only assume.

import { createServer, type Server, type Socket } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialTcp } from '../../../adapters/node-adapters.js'
import { createDialTls } from '../../../adapters/tls-adapter.js'
import { generateSelfSignedFixture } from '../../../adapters/tests/tls-adapter.test-helpers.js'
import { HandleTable } from '../../../handles/handles.js'
import { createSocketRelay } from '../socket.js'
import { createPortRegistry } from '../port-registry.js'
import type { RegisteredSocket } from '../port-transport.js'
import type { FailableTcpSocket } from '../../../handles/handle-contracts.js'
import { fakePort } from '../../tests/ipc.test-helpers.js'

describe('createSocketRelay against a real local TCP server', () => {
  let server: Server
  const accepted: Socket[] = []

  afterEach(async () => {
    for (const socket of accepted.splice(0)) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })

  async function listen (): Promise<number> {
    server = createServer((socket) => { accepted.push(socket) })
    return await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        resolve(typeof address === 'object' && address !== null ? address.port : 0)
      })
    })
  }

  async function until (condition: () => boolean): Promise<void> {
    for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  }

  it('the app ending its side and the peer ending its own releases the handle', async () => {
    const dialed = await dialTcp(['127.0.0.1'], await listen(), new AbortController().signal)
    await until(() => accepted.length > 0)
    const peer = accepted[0]
    if (peer === undefined) throw new Error('server never accepted a connection')
    const peerSawEnd = new Promise<void>((resolve) => { peer.on('end', () => { resolve() }); peer.resume() })

    const close = vi.fn(async () => { await dialed.destroy('closed') })
    const socket: FailableTcpSocket = {
      ...dialed,
      id: 'handle-1',
      closed: new Promise<void>(() => {}),
      close,
      fail: () => {},
      abort: () => {},
      onUnlink: () => {}
    }
    const port = fakePort()
    createSocketRelay({ origin: 'https://app.example', socket, port, registry: createPortRegistry<RegisteredSocket>(), readWindowBytes: 1_024, writeWindowBytes: 1_024 })

    port.emit({ kind: 'write-end', handleId: 'handle-1' })
    await peerSawEnd
    expect(close).not.toHaveBeenCalled()

    peer.end()
    await until(() => close.mock.calls.length > 0)

    expect(close).toHaveBeenCalledTimes(1)
    expect(port.sent).toContainEqual({ kind: 'end', handleId: 'handle-1' })
  }, 15_000)
})

// What the OTHER side of a connection sees, through the real handle table: a cut is an RST (contracts/handles.ts's close
// table), and only an RST tells a peer that the connection broke rather than ended. Nothing is pending in either
// direction: bytes the broker has not read make the system send an RST whatever the broker does, and libuv reports an RST
// that finds bytes the peer has not read as an ordinary end.
describe('a connection that is cut, as its peer sees it', () => {
  const ORIGIN = 'https://app.example'
  const GRANT = 'grant-1'
  const closing: Array<() => void> = []
  afterEach(() => { for (const close of closing.splice(0)) close() })

  async function relayed (secure: boolean): Promise<{ table: HandleTable, port: ReturnType<typeof fakePort>, id: string, seen: Promise<string> }> {
    let seen: (what: string) => void = () => {}
    const saw = new Promise<string>((resolve) => { seen = resolve })
    const { cert, key } = secure ? generateSelfSignedFixture() : { cert: '', key: '' }
    const onPeer = (socket: Socket): void => {
      closing.push(() => { socket.destroy() })
      socket.on('end', () => { seen('an ordinary end') })
      socket.on('error', (error: NodeJS.ErrnoException) => { seen(String(error.code)) })
      socket.on('data', (chunk) => { socket.write(chunk) })
    }
    const server = secure ? createTlsServer({ cert, key }, onPeer) : createServer(onPeer)
    closing.push(() => { server.close() })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const { port: at } = server.address() as { port: number }
    const never = new AbortController().signal
    const dialed = secure
      ? await createDialTls()({ host: '127.0.0.1', port: at }, { rejectUnauthorized: false }, never)
      : await dialTcp(['127.0.0.1'], at, never)

    const table = new HandleTable()
    const { id, closed } = table.acquire({ origin: ORIGIN, kind: 'tcpSocket', authorisedBy: { by: 'grant', grantId: GRANT }, destroy: dialed.destroy })
    closed.catch(() => {})
    const socket: FailableTcpSocket = {
      ...dialed,
      id,
      closed,
      close: async () => { await table.release(ORIGIN, id) },
      fail: (code, platformCode) => { table.fail(ORIGIN, id, code, platformCode) },
      abort: () => { table.abort(ORIGIN, id) },
      onUnlink: (listener) => { table.onUnlink(ORIGIN, id, listener) }
    }
    const port = fakePort()
    createSocketRelay({ origin: ORIGIN, socket, port, registry: createPortRegistry<RegisteredSocket>(), readWindowBytes: 1_024, writeWindowBytes: 1_024 })
    port.emit({ kind: 'write', handleId: id, chunk: new Uint8Array([1]) })
    // The byte's way there and back: a secure peer that is still writing its session tickets when the RST comes loses the
    // error to that write, and then reads an ordinary end.
    await vi.waitFor(() => { expect(port.sent).toContainEqual(expect.objectContaining({ kind: 'data' })) })
    return { table, port, id, seen: saw }
  }

  for (const secure of [false, true]) {
    const name = secure ? 'a secure connection' : 'a connection'
    it(`${name} the app resets`, async () => {
      const { port, id, seen } = await relayed(secure)
      port.emit({ kind: 'write-abort', handleId: id })
      expect(await seen).toBe('ECONNRESET')
      expect(port.sent).toContainEqual(expect.objectContaining({ kind: 'end', handleId: id, code: 'reset' }))
    }, 15_000)

    it(`${name} whose permission is taken away`, async () => {
      const { table, port, id, seen } = await relayed(secure)
      await table.revoke(ORIGIN, GRANT)
      expect(await seen).toBe('ECONNRESET')
      expect(port.sent).toContainEqual(expect.objectContaining({ kind: 'end', handleId: id, code: 'revoked' }))
    }, 15_000)

    it(`${name} the app closes ends in order`, async () => {
      const { table, id, seen } = await relayed(secure)
      await table.release(ORIGIN, id)
      expect(await seen).toBe('an ordinary end')
    }, 15_000)
  }
})
