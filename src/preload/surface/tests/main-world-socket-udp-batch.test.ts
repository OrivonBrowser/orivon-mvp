// What a page's UDP socket gathers into one crossing of the bridge, and what it never does for that: reorder, hold back,
// share bytes, or pass the outbound window.

import { describe, expect, it, vi } from 'vitest'
import { installOrivon } from '../main-world-socket.js'
import { installStreamBuilders } from '../main-world-streams.js'
import { installUdpSockets } from '../main-world-udp.js'
import type { MainWorldDatagram } from '../main-world-bridges.js'
import { BATCH_COUNT } from '../../../shared/datagram-batch.js'
import { LIMITS, asPage, fakeBridge, fakeSocketBridgeResult, fakeUdpBridgeResult, installWithStreams } from './main-world-socket.test-helpers.js'

const WINDOW = 64
const turn = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }
const datagram = (number: number, over: Partial<MainWorldDatagram> = {}): MainWorldDatagram => ({ data: new Uint8Array([number]), address: '10.0.0.9', port: 1234, family: 'IPv4', ...over })

interface Page {
  readonly udp: ReturnType<typeof fakeUdpBridgeResult>
  readonly socket: { readonly close: () => Promise<void> }
  readonly writer: WritableStreamDefaultWriter<MainWorldDatagram>
  readonly reader: ReadableStreamDefaultReader<MainWorldDatagram>
}

async function bound (udp = fakeUdpBridgeResult()): Promise<Page> {
  const target: Record<string, unknown> = {}
  installWithStreams(fakeBridge(fakeSocketBridgeResult(), udp), { ...LIMITS, inboundDatagramWindow: 256, outboundDatagramWindow: WINDOW }, target)
  const orivon = asPage(target.orivon) as { net: { udpBind: (opts: unknown) => Promise<{ readable: ReadableStream<MainWorldDatagram>, writable: WritableStream<MainWorldDatagram>, close: () => Promise<void> }> } }
  const socket = await orivon.net.udpBind({ port: 6881 })
  return { udp, socket, writer: socket.writable.getWriter(), reader: socket.readable.getReader() }
}

const firstBytes = (datagrams: readonly MainWorldDatagram[]): Array<number | undefined> => datagrams.map(({ data }) => data[0])
const upTo = (count: number): number[] => Array.from({ length: count }, (_, i) => i)

describe('a page\'s datagrams out', () => {
  it('cross together when written in one go, in order', async () => {
    const { udp, writer } = await bound()
    await Promise.all(upTo(40).map(async (n) => { await writer.write(datagram(n)) }))
    await turn()
    expect(udp.batches).toEqual([40])
    expect(firstBytes(udp.sent)).toEqual(upTo(40))
  })

  it('leave before the turn they were written in is over, with no timer', async () => {
    const { udp, writer } = await bound()
    vi.useFakeTimers()
    try {
      void writer.write(datagram(1))
      for (let i = 0; i < 60; i += 1) await Promise.resolve()
      expect(firstBytes(udp.sent)).toEqual([1])
    } finally {
      vi.useRealTimers()
    }
  })

  it('carry the bytes, the address, the port and the time to live they were written with', async () => {
    const { udp, writer } = await bound()
    const buffer = new Uint8Array([1])
    const written = [datagram(0, { data: buffer, ttl: 1 }), datagram(0, { address: '2001:db8::1', port: 65535, family: 'IPv6' }), datagram(3, { ttl: 255 })]
    await writer.write(written[0] as MainWorldDatagram)
    // The page's own buffer again, as soon as the write is answered.
    buffer[0] = 99
    for (const next of written.slice(1)) await writer.write(next)
    await turn()
    expect(udp.sent).toEqual([datagram(1, { ttl: 1 }), written[1], written[2]])
  })

  it('stop at the window until some are answered', async () => {
    const { udp, writer } = await bound()
    const all = Promise.all(upTo(WINDOW + 10).map(async (n) => { await writer.write(datagram(n)) }))
    await turn()
    expect(udp.sent).toHaveLength(WINDOW)
    udp.emitSettled(4)
    await turn()
    expect(udp.sent).toHaveLength(WINDOW + 4)
    udp.emitSettled(WINDOW)
    await all
    await turn()
    expect(firstBytes(udp.sent)).toEqual(upTo(WINDOW + 10))
  })

  it('go alone, in their place, when they are what no batch can say', async () => {
    const { udp, writer } = await bound()
    const odd = [datagram(1, { ttl: 0 }), datagram(2, { ttl: 1.5 }), datagram(3, { port: 0 }), datagram(4, { address: '' }), datagram(4, { address: 'a'.repeat(254) }), datagram(5, { data: new Uint8Array(65508).fill(5) })]
    const all = [datagram(0), ...odd, datagram(6)]
    for (const each of all) await writer.write(each)
    await turn()
    expect(udp.sent).toEqual(all)
    expect(udp.batches).toEqual([1, 1])
  })

  it('cross as no more than a batch holds, however wide the window', async () => {
    const target: Record<string, unknown> = {}
    const limits = { ...LIMITS, inboundDatagramWindow: 256, outboundDatagramWindow: 200 }
    const udp = fakeUdpBridgeResult()
    installWithStreams(fakeBridge(fakeSocketBridgeResult(), udp), limits, target)
    const socket = await (asPage(target.orivon) as { net: { udpBind: (opts: unknown) => Promise<{ writable: WritableStream<MainWorldDatagram> }> } }).net.udpBind({ port: 0 })
    const writer = socket.writable.getWriter()
    await Promise.all(upTo(150).map(async (n) => { await writer.write(datagram(n)) }))
    await turn()
    expect(Math.max(...udp.batches)).toBeLessThanOrEqual(BATCH_COUNT)
    expect(firstBytes(udp.sent)).toEqual(upTo(150))
  })

  it('give their room back when they could not be posted at all', async () => {
    const udp = fakeUdpBridgeResult()
    const { writer } = await bound({ ...udp, send: async () => { throw Object.assign(new Error('no'), { code: 'invalid' }) } })
    await expect(writer.write(datagram(0, { port: 0 }))).rejects.toMatchObject({ code: 'invalid' })
  })

  it('leave before the socket is closed behind them', async () => {
    const udp = fakeUdpBridgeResult()
    const order: string[] = []
    const { writer, socket } = await bound({ ...udp, sendMany: () => { order.push('sent') }, close: async () => { order.push('closed') } })
    void writer.write(datagram(1)).catch(() => {})
    await Promise.resolve()
    await socket.close()
    expect(order).toEqual(['sent', 'closed'])
  })
})

describe('a page that ends its writing', () => {
  it('has what it wrote sent before the socket closes', async () => {
    const udp = fakeUdpBridgeResult()
    const order: string[] = []
    const { writer } = await bound({ ...udp, sendMany: () => { order.push('sent') }, close: async () => { order.push('closed') } })
    void writer.write(datagram(1))
    await writer.close()
    expect(order).toEqual(['sent', 'closed'])
  })
})

describe('a page\'s datagrams in', () => {
  it('are told apart again, in order, each with its source', async () => {
    const { udp, reader } = await bound()
    const sent = [datagram(1), datagram(2, { address: '2001:db8::1', family: 'IPv6', port: 9 }), datagram(0, { data: new Uint8Array(0) }), datagram(4)]
    udp.emitMany(sent)
    const got: unknown[] = []
    for (let i = 0; i < sent.length; i += 1) got.push((await reader.read()).value)
    expect(got).toEqual(sent)
  })

  it('have bytes of their own, so that a page may keep or transfer one', async () => {
    const { udp, reader } = await bound()
    udp.emitMany([datagram(1), datagram(2)])
    const first = (await reader.read()).value as MainWorldDatagram
    const second = (await reader.read()).value as MainWorldDatagram
    expect(first.data.buffer.byteLength).toBe(1)
    structuredClone(first.data, { transfer: [first.data.buffer as ArrayBuffer] })
    expect(second.data).toEqual(new Uint8Array([2]))
  })

  it('are credited once for what was read in one go, and all of it', async () => {
    const { udp, reader } = await bound()
    udp.emitMany(upTo(20).map((n) => datagram(n, { data: new Uint8Array(100) })))
    for (let i = 0; i < 20; i += 1) await reader.read()
    await turn()
    expect(udp.consumed).toEqual([{ datagrams: 20, bytes: 2000 }])
  })
})

describe('the builder of a page\'s UDP socket', () => {
  it('needs nothing from its own file: what is serialised into the page works there alone', async () => {
    const install = new Function(`return (${installUdpSockets.toString()})`)() as typeof installUdpSockets
    const target: Record<string, unknown> = {}
    const limits = { ...LIMITS, inboundDatagramWindow: 256, outboundDatagramWindow: WINDOW }
    const udp = fakeUdpBridgeResult()
    install(limits, target)
    installStreamBuilders(target)
    installOrivon(fakeBridge(fakeSocketBridgeResult(), udp), limits, target)
    const socket = await (asPage(target.orivon) as { net: { udpBind: (opts: unknown) => Promise<{ writable: WritableStream<MainWorldDatagram>, readable: ReadableStream<MainWorldDatagram> }> } }).net.udpBind({ port: 0 })
    await socket.writable.getWriter().write(datagram(3))
    udp.emitMany([datagram(4), datagram(5)])
    expect((await socket.readable.getReader().read()).value).toEqual(datagram(4))
    await turn()
    expect(firstBytes(udp.sent)).toEqual([3])
  })

  it('is gone from the page once the stream builders have it, and without it a bind is refused before the browser is asked', async () => {
    const slot = Symbol.for('orivon.internal-udp')
    const target: Record<symbol | string, unknown> = {}
    installUdpSockets(LIMITS, target)
    expect(Object.getOwnPropertyDescriptor(target, slot)).toMatchObject({ enumerable: false })
    installStreamBuilders(target)
    expect(Object.getOwnPropertySymbols(target)).not.toContain(slot)

    const without: Record<string, unknown> = {}
    const bridge = fakeBridge(fakeSocketBridgeResult(), fakeUdpBridgeResult())
    const bind = vi.spyOn(bridge, 'netUdpBind')
    installStreamBuilders(without)
    installOrivon(bridge, LIMITS, without)
    await expect((asPage(without.orivon) as { net: { udpBind: (opts: unknown) => Promise<unknown> } }).net.udpBind({ port: 0 })).rejects.toMatchObject({ code: 'denied' })
    expect(bind).not.toHaveBeenCalled()
  })
})
