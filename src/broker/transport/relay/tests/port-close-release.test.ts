// A page that reloads, crashes or closes its tab only closes its ports: the handle and its socket slot go then, on a real HandleTable.
import { describe, expect, it, vi } from 'vitest'
import { HandleTable } from '../../../handles/handles.js'
import type { FailableTcpSocket, FailableUdpSocket } from '../../../handles/handle-contracts.js'
import { createDatagramRelay } from '../datagram.js'
import { createSocketRelay } from '../socket.js'
import { createPortRegistry } from '../port-registry.js'
import type { RegisteredSocket } from '../port-transport.js'
import { fakePort, tick } from '../../tests/ipc.test-helpers.js'

const ORIGIN = 'https://app.example'

function acquire (kind: 'tcpSocket' | 'udpSocket', destroy: () => Promise<void> | void): { table: HandleTable, handle: Record<string, unknown> } {
  const table = new HandleTable()
  const entry = table.acquire({ origin: ORIGIN, kind, authorisedBy: { by: 'grant', grantId: 'grant' }, destroy })
  return {
    table,
    handle: {
      id: entry.id,
      closed: entry.closed,
      close: async (): Promise<void> => { await table.release(ORIGIN, entry.id) },
      fail: () => {},
      abort: () => {},
      onUnlink: (listener: Parameters<HandleTable['onUnlink']>[2]) => { table.onUnlink(ORIGIN, entry.id, listener) }
    }
  }
}

describe('a closed port gives the socket back', () => {
  it('releases a tcp handle at once, and leaves its reader until what was written has gone out', async () => {
    let flushed: () => void = () => {}
    const destroy = vi.fn(async () => { await new Promise<void>((resolve) => { flushed = resolve }) })
    const cancelled = vi.fn()
    const { table, handle } = acquire('tcpSocket', destroy)
    const port = fakePort()
    createSocketRelay({
      origin: ORIGIN,
      socket: { ...handle, readable: new ReadableStream<Uint8Array>({ cancel: cancelled }), writable: new WritableStream() } as unknown as FailableTcpSocket,
      port,
      registry: createPortRegistry<RegisteredSocket>(),
      readWindowBytes: 1_024,
      writeWindowBytes: 1_024
    })

    port.simulateClose()
    await tick()
    expect(table.counts(ORIGIN).sockets).toBe(0)
    expect(destroy).toHaveBeenCalledWith('closed')
    expect(cancelled).not.toHaveBeenCalled()

    flushed()
    await tick()
    expect(cancelled).toHaveBeenCalled()
  })

  it('leaves the reader of a tcp socket alone when its page\'s session ends, until what was written has gone out', async () => {
    let flushed: () => void = () => {}
    const destroy = vi.fn(async () => { await new Promise<void>((resolve) => { flushed = resolve }) })
    const cancelled = vi.fn()
    const { table, handle } = acquire('tcpSocket', destroy)
    const port = fakePort()
    createSocketRelay({
      origin: ORIGIN,
      socket: { ...handle, readable: new ReadableStream<Uint8Array>({ cancel: cancelled }), writable: new WritableStream() } as unknown as FailableTcpSocket,
      port,
      registry: createPortRegistry<RegisteredSocket>(),
      readWindowBytes: 1_024,
      writeWindowBytes: 1_024
    })

    const dropped = table.dropOrigin(ORIGIN)
    port.simulateClose()
    await tick()
    expect(destroy).toHaveBeenCalledWith('sessionEnded')
    expect(cancelled).not.toHaveBeenCalled()

    flushed()
    await dropped
    await tick()
    expect(cancelled).toHaveBeenCalled()
  })

  it('releases a udp handle, so its port is unbound', async () => {
    const destroy = vi.fn()
    const { table, handle } = acquire('udpSocket', destroy)
    const port = fakePort()
    createDatagramRelay({
      origin: ORIGIN,
      socket: { ...handle, readable: new ReadableStream(), droppedInbound: 0, send: async () => {} } as unknown as FailableUdpSocket,
      port,
      registry: createPortRegistry<RegisteredSocket>(),
      inboundWindow: 8,
      inboundWindowBytes: 1_024,
      outboundWindow: 8
    })

    port.simulateClose()
    await tick()
    expect(table.counts(ORIGIN).sockets).toBe(0)
    expect(destroy).toHaveBeenCalledOnce()
  })
})
