// The write-side counterpart of ./port-pump-real-socket.test.ts: proves
// createPortSink against a real local TCP server and a real dialTcp()/
// ../../../adapters/socket-streams.ts socket, not only the synthetic streams
// port-sink.test.ts drives. Three things only a real socket can prove: bytes
// the sink accepts actually reach a real peer, a real peer reset reaches the
// sink's WriteFailedMessage with the genuine errno as platformCode
// (mirroring port-pump-real-socket's own case for the read direction), and
// the half-close case below.
//
// A peer FIN leaves our writable open, as handle-contracts.md's close table
// has it: what the app writes after it reaches the peer.

import { createServer, type Server, type Socket } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialTcp } from '../../../adapters/node-adapters.js'
import { createPortSink } from '../port-sink.js'
import type { PortSink } from '../port-sink.js'
import { mapSocketError } from '../socket.js'
import type { WriteAckMessage, WriteFailedMessage } from '../../../../contracts/ipc.js'

function neverAborts (): AbortSignal {
  return new AbortController().signal
}

describe('createPortSink against a real local TCP server', () => {
  let server: Server
  let port: number
  let acceptedSockets: Socket[]

  function listen (): Promise<void> {
    acceptedSockets = []
    server = createServer((socket) => { acceptedSockets.push(socket) })
    return new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        port = typeof address === 'object' && address !== null ? address.port : 0
        resolve()
      })
    })
  }

  afterEach(async () => {
    await new Promise<void>((resolve) => { server.close(() => resolve()) })
  })

  async function firstAccepted (): Promise<Socket> {
    for (let i = 0; i < 100 && acceptedSockets.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    const socket = acceptedSockets[0]
    if (socket === undefined) throw new Error('server never accepted a connection')
    return socket
  }

  it('bytes accepted by the sink actually reach the real peer, and are acked', async () => {
    await listen()
    const dialed = await dialTcp(['127.0.0.1'], port, neverAborts())
    const peer = await firstAccepted()
    const peerReceived = new Promise<Buffer>((resolve) => peer.once('data', (chunk: Buffer) => { resolve(chunk) }))
    const sent: Array<WriteAckMessage | WriteFailedMessage> = []

    const sink = createPortSink({
      handleId: 'h1', writable: dialed.writable, send: (m) => { sent.push(m) }, windowBytes: 1_024
    })
    sink.handleWrite({ kind: 'write', handleId: 'h1', chunk: new Uint8Array([1, 2, 3, 4]) })

    expect(Array.from(await peerReceived)).toEqual([1, 2, 3, 4])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(sent).toContainEqual({ kind: 'write-ack', handleId: 'h1', bytesAccepted: 4 })

    await dialed.destroy('closed')
  }, 15_000)

  it('a real peer reset fails the pending write with reset and the genuine errno as platformCode', async () => {
    await listen()
    const dialed = await dialTcp(['127.0.0.1'], port, neverAborts())
    const peer = await firstAccepted()
    const sent: Array<WriteAckMessage | WriteFailedMessage> = []

    const sink = createPortSink({
      handleId: 'h1', writable: dialed.writable, send: (m) => { sent.push(m) }, windowBytes: 64 * 1024,
      mapError: mapSocketError
    })

    // Force the peer's kernel buffer to reject rather than accept: resetting
    // the connection is what makes our own pending/next write observe a real
    // ECONNRESET, the same way node-adapters.test.ts's "destroy('revoked')"
    // case proves the peer's side of this.
    peer.resetAndDestroy()
    await new Promise((resolve) => setTimeout(resolve, 50))
    sink.handleWrite({ kind: 'write', handleId: 'h1', chunk: new Uint8Array([9, 9, 9]) })
    await new Promise((resolve) => setTimeout(resolve, 50))

    const failure = sent.find((m): m is WriteFailedMessage => m.kind === 'write-failed')
    expect(failure?.code).toBe('reset')
    expect(failure?.platformCode).toBe('ECONNRESET')
  }, 15_000)

  it('handleAbort produces a real RST against a real peer when onAbort resets the underlying socket (B-F6)', async () => {
    // handle-contracts.md's close table specifies `writable.abort(e)` -> RST
    // sent, `closed` rejects 'reset'. writer.abort() alone cannot produce
    // that -- it calls the underlying duplex's plain destroy(), confirmed
    // empirically (Node 24.11.1) to send a clean FIN, not an RST. The real
    // reset has to happen at the raw socket level, which is exactly what
    // `onAbort` is for: production wires it to HandleTable.abort, which
    // tells node-adapters.ts's destroySocket to use the 'aborted' reason
    // (resetAndDestroy()) -- modelled here by wiring it straight to this
    // socket's own destroy().
    await listen()
    const dialed = await dialTcp(['127.0.0.1'], port, neverAborts())
    const peer = await firstAccepted()
    const peerErrored = new Promise<NodeJS.ErrnoException>((resolve) => { peer.once('error', resolve) })
    const peerClosed = new Promise<boolean>((resolve) => { peer.once('close', (hadError) => { resolve(hadError) }) })

    const sink = createPortSink({
      handleId: 'h1',
      writable: dialed.writable,
      send: () => {},
      windowBytes: 1_024,
      onAbort: () => { void dialed.destroy('aborted') }
    })
    sink.handleAbort({ kind: 'write-abort', handleId: 'h1' })

    const error = await peerErrored
    expect(error.code).toBe('ECONNRESET')
    expect(await peerClosed).toBe(true)
  }, 15_000)

  it('what is written after the peer has ended reaches it, and our end after that', async () => {
    await listen()
    const dialed = await dialTcp(['127.0.0.1'], port, neverAborts())
    const peer = await firstAccepted()
    const sent: Array<WriteAckMessage | WriteFailedMessage> = []
    const onSinkFailed = vi.fn()

    const sink = createPortSink({
      handleId: 'h1', writable: dialed.writable, send: (m) => { sent.push(m) }, windowBytes: 1_024,
      mapError: mapSocketError, onSinkFailed
    })

    const heard: Buffer[] = []
    const ended = new Promise<void>((resolve) => { peer.on('data', (chunk) => { heard.push(chunk) }).once('end', () => { resolve() }) })
    peer.end()
    const reader = dialed.readable.getReader()
    expect((await reader.read()).done).toBe(true)

    sink.handleWrite({ kind: 'write', handleId: 'h1', chunk: new Uint8Array([1, 2, 3]) })
    sink.handleEnd({ kind: 'write-end', handleId: 'h1' })
    await ended

    expect([...Buffer.concat(heard)]).toEqual([1, 2, 3])
    expect(sent).toEqual([{ kind: 'write-ack', handleId: 'h1', bytesAccepted: 3 }])
    expect(onSinkFailed).not.toHaveBeenCalled()

    await dialed.destroy('failed')
  }, 15_000)

  it('a write to a peer that is gone for good is taken, and the reset it is answered with fails the handle with no other write', async () => {
    await listen()
    const dialed = await dialTcp(['127.0.0.1'], port, neverAborts())
    const peer = await firstAccepted()
    peer.resume()
    const sent: Array<WriteAckMessage | WriteFailedMessage> = []
    let sink: PortSink | undefined
    const failed = new Promise<string>((resolve) => {
      sink = createPortSink({
        handleId: 'h1', writable: dialed.writable, send: (m) => { sent.push(m) }, windowBytes: 1_024, mapError: mapSocketError, onSinkFailed: resolve
      })
    })
    peer.end()
    expect((await dialed.readable.getReader().read()).done).toBe(true)
    peer.destroy()
    await new Promise((resolve) => setTimeout(resolve, 50))
    sink?.handleWrite({ kind: 'write', handleId: 'h1', chunk: new Uint8Array([1]) })

    expect(await failed).toBe('reset')
    expect(sent).toEqual([{ kind: 'write-ack', handleId: 'h1', bytesAccepted: 1 }, { kind: 'write-failed', handleId: 'h1', code: 'reset', platformCode: expect.stringMatching(/^(EPIPE|ECONNRESET)$/) }])
    await dialed.destroy('failed')
  }, 15_000)
})
