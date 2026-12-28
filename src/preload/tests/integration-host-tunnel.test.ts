import { describe, expect, it, vi } from 'vitest'
import { TUNNEL_STREAM } from '../../integrations/host-protocol.js'
import type { FromIntegration } from '../../integrations/host-protocol.js'
import { createHostTunnel } from '../integration-host-tunnel.js'
import type { TunnelRun } from '../integration-host-tunnel.js'
import type { PortLike } from '../ports/socket.js'

const OPEN = { type: 'tunnel-open', id: 5, host: 'example.test', port: 443, isolation: 'a'.repeat(32) } as const

interface Stand {
  readonly posted: FromIntegration[]
  readonly frames: Array<{ kind: string, chunk?: Uint8Array }>
  readonly closed: () => boolean
  readonly tunnel: ReturnType<typeof createHostTunnel>
  readonly port: PortLike
  /** Settles what the tunnel did on later turns. */
  readonly settle: () => Promise<void>
}

/** A tunnel over a port that acknowledges every write at once, as the browser's sink does when the client has room. */
function stand (options: { readonly waitForPort?: () => Promise<PortLike>, readonly post?: (message: FromIntegration) => void } = {}): Stand {
  const posted: FromIntegration[] = []
  const frames: Array<{ kind: string, chunk?: Uint8Array }> = []
  let listener: ((message: unknown) => void) | undefined
  let closed = false
  const port: PortLike = {
    postMessage: (message) => {
      const frame = message as { kind: string, handleId: string, chunk?: Uint8Array }
      frames.push({ kind: frame.kind, ...(frame.chunk === undefined ? {} : { chunk: frame.chunk }) })
      if (frame.kind === 'write') queueMicrotask(() => { listener?.({ kind: 'write-ack', handleId: frame.handleId, bytesAccepted: frame.chunk?.byteLength ?? 0 }) })
    },
    onMessage: (next) => { listener = next },
    close: () => { closed = true }
  }
  const tunnel = createHostTunnel({
    post: options.post ?? ((message) => { posted.push(message) }),
    waitForPort: options.waitForPort ?? (async () => await Promise.resolve(port))
  })
  return { posted, frames, closed: () => closed, tunnel, port, settle: async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve() } }
}

const thrown = (run: () => unknown): unknown => { try { run() } catch (error) { return error } return undefined }

describe('registering the opener', () => {
  it('says the host is ready as a tunnel, providing no code', () => {
    const { tunnel, posted } = stand()
    tunnel.bridge.provide(async () => {})
    expect(posted).toEqual([{ type: 'ready', provides: [], tunnel: true }])
  })

  it('refuses a second opener with a plain object carrying the code, so it survives the bridge', () => {
    const { tunnel } = stand()
    tunnel.bridge.provide(async () => {})
    const error = thrown(() => { tunnel.bridge.provide(async () => {}) })
    expect(error instanceof Error).toBe(false)
    expect(error).toMatchObject({ code: 'invalid' })
  })

  it('does not keep an opener it could not announce, so the page may try again', () => {
    let failing = true
    const { tunnel, posted } = stand({ post: (message) => { if (failing) throw new Error('the port is full'); posted.push(message) } })
    expect(() => { tunnel.bridge.provide(async () => {}) }).toThrow('the port is full')
    failing = false
    tunnel.bridge.provide(async () => {})
    expect(posted).toEqual([{ type: 'ready', provides: [], tunnel: true }])
  })
})

describe('a datagram channel the browser asks for', () => {
  const OPEN_UDP = { type: 'tunnel-open', id: 6, kind: 'udp', isolation: 'a'.repeat(32) } as const

  it('is refused as denied by a tunnel that gave no opener of datagram channels', async () => {
    const { tunnel, posted, settle } = stand()
    const run = vi.fn<TunnelRun>(async () => {})
    tunnel.bridge.provide(run)
    tunnel.open(OPEN_UDP)
    await settle()
    expect(posted.at(-1)).toEqual({ type: 'tunnel-opened', id: 6, ok: false, failure: 'denied' })
    expect(run).not.toHaveBeenCalled()
  })

  it('says the opener was given, runs it for the identity, and posts only bytes, a text address and a whole port', async () => {
    const { tunnel, posted, frames, settle } = stand()
    const refused: unknown[] = []
    tunnel.bridge.provide(async () => {}, async (socket, target, opened) => {
      expect(target).toEqual({ isolation: OPEN_UDP.isolation })
      opened(true)
      await socket.send({ data: new Uint8Array([9]), address: 'dns.example', port: 53, family: 'IPv4' })
      await socket.send({ data: 'text' as never, address: 'dns.example', port: 53, family: 'IPv4' }).catch((error: unknown) => { refused.push(error) })
    })
    tunnel.open(OPEN_UDP)
    await settle()
    expect(posted).toEqual([{ type: 'ready', provides: [], tunnel: true, datagrams: true }, { type: 'tunnel-opened', id: 6, ok: true }])
    expect(frames.map((frame) => frame.kind)).toEqual(['send'])
    expect(refused).toMatchObject([{ code: 'invalid' }])
  })
})

describe('a stream the browser asks for', () => {
  it('says it is not opened when no opener was registered', async () => {
    const { tunnel, posted, settle } = stand()
    tunnel.open(OPEN)
    await settle()
    expect(posted).toEqual([{ type: 'tunnel-opened', id: 5, ok: false }])
  })

  it('runs the opener with the target and the isolation token, and says opened once however often it is told', async () => {
    const { tunnel, posted, settle } = stand()
    const run = vi.fn<TunnelRun>(async (_socket, _target, opened) => { opened(true); opened(true); opened(false) })
    tunnel.bridge.provide(run)
    posted.length = 0
    tunnel.open(OPEN)
    await settle()
    expect(run.mock.calls[0]?.[1]).toEqual({ host: 'example.test', port: 443, isolation: 'a'.repeat(32) })
    expect(posted).toEqual([{ type: 'tunnel-opened', id: 5, ok: true }])
  })

  it('builds the socket over the port of that stream, named by the id the browser gave it', async () => {
    const asked: string[] = []
    const { tunnel, settle } = stand()
    tunnel.bridge.provide(async (socket, _target, opened) => { asked.push(socket.id, socket.remoteAddress, String(socket.remotePort)); opened(true) })
    tunnel.open(OPEN)
    await settle()
    expect(asked).toEqual(['5', 'example.test', '443'])
  })

  it.each([
    ['the opener throws', async () => { throw new Error('the page failed') }],
    ['the opener returns without having said it opened', async () => {}]
  ])('says it is not opened and closes the stream\'s port when %s', async (_name, run) => {
    const { tunnel, posted, closed, settle } = stand()
    tunnel.bridge.provide(run as TunnelRun)
    posted.length = 0
    tunnel.open(OPEN)
    await settle()
    expect(posted).toEqual([{ type: 'tunnel-opened', id: 5, ok: false }])
    expect(closed()).toBe(true)
  })

  it('carries the code and the cleaned words a refusal gave, and drops a code that is not one of the spellings', async () => {
    const { tunnel, posted, settle } = stand()
    tunnel.bridge.provide(async (_socket, target, opened) => {
      if (target.port === 443) opened(false, 'unavailable', '  this tunnel\n holds no   network ')
      else if (target.port === 444) opened(false, 'ECONNREFUSED', { not: 'text' })
      else opened(false, 'denied', 'x'.repeat(5000))
    })
    posted.length = 0
    tunnel.open(OPEN)
    tunnel.open({ ...OPEN, id: 6, port: 444 })
    tunnel.open({ ...OPEN, id: 7, port: 445 })
    await settle()
    expect(posted).toEqual([
      { type: 'tunnel-opened', id: 5, ok: false, failure: 'unavailable', detail: 'this tunnel holds no network' },
      { type: 'tunnel-opened', id: 6, ok: false },
      { type: 'tunnel-opened', id: 7, ok: false, failure: 'denied', detail: 'x'.repeat(2048) }
    ])
  })

  it('sends no failure with a stream that opened, whatever the opener passed', async () => {
    const { tunnel, posted, settle } = stand()
    tunnel.bridge.provide(async (_socket, _target, opened) => { opened(true, 'denied', 'it opened') })
    posted.length = 0
    tunnel.open(OPEN)
    await settle()
    expect(posted).toEqual([{ type: 'tunnel-opened', id: 5, ok: true }])
  })

  it('says it is not opened when the port never arrives, and never runs the opener', async () => {
    const run = vi.fn<TunnelRun>(async () => {})
    const { tunnel, posted, settle } = stand({ waitForPort: async () => await Promise.reject(new Error('no port')) })
    tunnel.bridge.provide(run)
    posted.length = 0
    tunnel.open(OPEN)
    await settle()
    expect(run).not.toHaveBeenCalled()
    expect(posted).toEqual([{ type: 'tunnel-opened', id: 5, ok: false }])
  })

  it('keeps its streams apart: each id has a socket of its own', async () => {
    const { tunnel, posted, settle } = stand()
    const ids: string[] = []
    tunnel.bridge.provide(async (socket, _target, opened) => { ids.push(socket.id); opened(true) })
    posted.length = 0
    tunnel.open(OPEN)
    tunnel.open({ ...OPEN, id: 6 })
    await settle()
    expect(ids.sort()).toEqual(['5', '6'])
    expect(posted).toEqual([{ type: 'tunnel-opened', id: 5, ok: true }, { type: 'tunnel-opened', id: 6, ok: true }])
  })
})

describe('what the page writes to a stream', () => {
  async function socketOf (): Promise<{ write: (chunk: Uint8Array) => Promise<void>, frames: Stand['frames'], settle: Stand['settle'] }> {
    const made = stand()
    let write: ((chunk: Uint8Array) => Promise<void>) | undefined
    made.tunnel.bridge.provide(async (socket, _target, opened) => { write = socket.write; opened(true) })
    made.tunnel.open(OPEN)
    await made.settle()
    if (write === undefined) throw new Error('the opener did not run')
    return { write, frames: made.frames, settle: made.settle }
  }

  it.each([
    ['a string', 'text'],
    ['a list of numbers', [1, 2, 3]],
    ['an ArrayBuffer', new ArrayBuffer(4)],
    ['a look-alike object', { byteLength: 3, length: 3, 0: 1 }],
    ['nothing', undefined]
  ])('refuses %s, with a plain object carrying the code, and sends nothing', async (_name, chunk) => {
    const { write, frames } = await socketOf()
    const error = await write(chunk as unknown as Uint8Array).then(() => undefined, (caught: unknown) => caught)
    expect(error instanceof Error).toBe(false)
    expect(error).toMatchObject({ code: 'invalid' })
    expect(frames).toEqual([])
  })

  it('copies the bytes before it sends anything, so the page changing its buffer afterwards changes nothing', async () => {
    const { write, frames, settle } = await socketOf()
    const chunk = Uint8Array.from([1, 2, 3, 4])
    const sent = write(chunk)
    chunk.fill(9)
    await sent
    await settle()
    expect(frames.map((frame) => [...(frame.chunk ?? [])])).toEqual([[1, 2, 3, 4]])
  })

  it('sends only the bytes of a view, not the buffer it sits in', async () => {
    const { write, frames } = await socketOf()
    const buffer = new Uint8Array(1000).fill(7)
    await write(buffer.subarray(10, 15))
    expect(frames).toHaveLength(1)
    expect(frames[0]?.chunk?.byteLength).toBe(5)
    expect(frames[0]?.chunk?.buffer.byteLength).toBe(5)
  })

  it('splits what is bigger than a frame into frames no bigger than one, in order and complete', async () => {
    const { write, frames } = await socketOf()
    const big = new Uint8Array(TUNNEL_STREAM.frameBytes * 2 + 1234).map((_byte, index) => index % 251)
    await write(big)
    const sizes = frames.map((frame) => frame.chunk?.byteLength ?? 0)
    expect(sizes.every((size) => size > 0 && size <= TUNNEL_STREAM.frameBytes)).toBe(true)
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(big.byteLength)
    const joined = new Uint8Array(big.byteLength)
    let at = 0
    for (const frame of frames) { joined.set(frame.chunk ?? [], at); at += frame.chunk?.byteLength ?? 0 }
    expect(joined).toEqual(big)
  })

  it('sends nothing for an empty chunk', async () => {
    const { write, frames } = await socketOf()
    await write(new Uint8Array(0))
    expect(frames).toEqual([])
  })
})
