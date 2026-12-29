import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { datagramsOf, streamsOf } from '../streams.js'
import type { MixTcp, MixUdp } from '../streams.js'

/** A stream of the client's that the test feeds by hand; `close` ends a waiting read, as the client's does. */
function fakeTcp () {
  const inbox: Array<Uint8Array | null> = []
  const written: number[] = []
  let wake: (() => void) | undefined
  let closed = 0
  const tcp: MixTcp = {
    read: async () => {
      while (inbox.length === 0) await new Promise<void>((resolve) => { wake = resolve })
      return inbox.shift() ?? null
    },
    write: async (bytes) => { written.push(...bytes) },
    close: async () => { closed += 1; inbox.push(null); wake?.() }
  }
  return { tcp, written, closes: () => closed, deliver: (chunk: Uint8Array | null) => { inbox.push(chunk); wake?.() } }
}

describe('the streams of a tunnel', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('does not pass a closed writing side on: the answer is still read, and the stream closes after ten quiet seconds', async () => {
    const fake = fakeTcp()
    const { readable, writable } = streamsOf(fake.tcp)
    const reader = readable.getReader()
    const writer = writable.getWriter()
    await writer.write(new Uint8Array([1, 2]))
    await writer.close()
    expect(fake.closes(), 'closing the client\'s stream would end its reading too').toBe(0)
    const first = reader.read()
    await vi.advanceTimersByTimeAsync(9_000)
    fake.deliver(new Uint8Array([3]))
    expect((await first).value).toEqual(new Uint8Array([3]))
    const next = reader.read()
    await vi.advanceTimersByTimeAsync(9_000)
    expect(fake.closes(), 'each chunk gives it ten seconds more').toBe(0)
    await vi.advanceTimersByTimeAsync(1_500)
    expect((await next).done).toBe(true)
    expect(fake.closes()).toBe(1)
    expect(fake.written).toEqual([1, 2])
  })

  it('ends when the far end ends, and closes the client\'s stream once', async () => {
    const fake = fakeTcp()
    const reader = streamsOf(fake.tcp).readable.getReader()
    fake.deliver(null)
    expect((await reader.read()).done).toBe(true)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(fake.closes()).toBe(1)
  })

  it.each(['cancel', 'abort'] as const)('closes at once on %s', async (how) => {
    const fake = fakeTcp()
    const { readable, writable } = streamsOf(fake.tcp)
    if (how === 'cancel') await readable.cancel()
    else await writable.abort()
    expect(fake.closes()).toBe(1)
  })
})

describe('the datagrams of a tunnel', () => {
  const socket = (recv: MixUdp['recv']): MixUdp & { closed: number, sent: unknown[] } => {
    const made = { closed: 0, sent: [] as unknown[], recv, sendTo: async (host: string, port: number, data: Uint8Array) => { made.sent.push([host, port, [...data]]) }, close: () => { made.closed += 1 } }
    return made
  }

  it('carries datagrams to the name or address given and back, and closes the socket with either side', async () => {
    let asked = 0
    const udp = socket(async () => { asked += 1; if (asked === 1) return { data: new Uint8Array([7]), host: '8.8.8.8', port: 53 }; return await new Promise(() => {}) })
    const { readable, writable } = datagramsOf(udp)
    const writer = writable.getWriter()
    await writer.write({ data: new Uint8Array([1]), address: 'name.example', port: 53 })
    expect(udp.sent).toEqual([['name.example', 53, [1]]])
    expect((await readable.getReader().read()).value).toEqual({ data: new Uint8Array([7]), address: '8.8.8.8', port: 53 })
    await writer.close()
    expect(udp.closed).toBe(1)
  })

  it('gives up a socket that fails at once again and again, and keeps one that is only quiet', async () => {
    let clock = 0
    let calls = 0
    const quiet = socket(async () => { calls += 1; clock += 5_000; if (calls < 20) throw new Error('timed out'); return { data: new Uint8Array([1]), host: 'h', port: 1 } })
    expect((await datagramsOf(quiet, () => clock).readable.getReader().read()).done).toBe(false)
    const broken = socket(async () => { throw new Error('broken') })
    await expect(datagramsOf(broken, () => clock).readable.getReader().read()).rejects.toThrow('broken')
    expect(broken.closed).toBe(1)
  })
})
