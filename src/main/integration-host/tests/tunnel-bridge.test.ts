import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTunnelBridge, documentRefusalOf, TUNNEL_LIMITS } from '../tunnel-bridge.js'
import type { TunnelBridge, TunnelConnection } from '../tunnel-bridge.js'
import { hostEnd, settle, tunnelRig } from './tunnel-fakes.js'
import type { MemoryPorts } from './tunnel-fakes.js'

const PRINCIPAL = 'integration:https://tunnel.example#relay'
const ISOLATION = '0123456789abcdef0123456789abcdef'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

function rigWith (limits: Parameters<typeof createTunnelBridge>[0]['limits'] = {}) {
  const rig = tunnelRig()
  const logged: string[] = []
  const bridge = createTunnelBridge({ principal: PRINCIPAL, ...rig.deps, log: (message) => { logged.push(message) }, limits })
  bridge.receive({ type: 'ready', provides: [], tunnel: true })
  return { ...rig, bridge, logged }
}

/** Opens one stream the way the preload answers it: the open is read, and the document says it opened. */
async function open (rig: ReturnType<typeof rigWith>, target = { host: 'example.test', port: 443 }): Promise<{ connection: TunnelConnection, id: number, ports: MemoryPorts }> {
  const pending = rig.bridge.openThrough(target.host, target.port, ISOLATION, new AbortController().signal)
  await settle()
  const message = rig.sent.at(-1)
  if (message?.type !== 'tunnel-open') throw new Error('no tunnel-open was sent')
  rig.bridge.receive({ type: 'tunnel-opened', id: message.id, ok: true })
  const connection = await pending
  return { connection, id: message.id, ports: rig.delivered.get(message.id)! }
}

const bytes = (length: number, fill = 7): Uint8Array => new Uint8Array(length).fill(fill)

describe('opening a stream', () => {
  it('asks the document to open it with the target and the isolation token, and hands its port to the host', async () => {
    const rig = rigWith()
    const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    await settle()

    expect(rig.sent).toEqual([{ type: 'tunnel-open', id: 1, host: 'example.test', port: 443, isolation: ISOLATION }])
    expect(rig.delivered.get(1)).toBeDefined()
    rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: true })
    await expect(pending).resolves.toMatchObject({ read: expect.any(Function) })
    expect(rig.bridge.size()).toBe(1)
  })

  it('is refused when the document says it could not open the connection, and the port is closed', async () => {
    const rig = rigWith()
    const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    await settle()
    rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: false })

    await expect(pending).rejects.toMatchObject({ code: 'unreachable' })
    expect(rig.delivered.get(1)?.closedByMain()).toBe(true)
    expect(rig.bridge.size()).toBe(0)
  })

  it('keeps what the document said when it refused: the code and the words, on an unreachable error', async () => {
    const rig = rigWith()
    const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    await settle()
    rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: false, failure: 'unavailable', detail: 'this tunnel holds no network' })
    const error = await pending.then(() => undefined, (rejected: unknown) => rejected)
    expect(error).toMatchObject({ code: 'unreachable' })
    expect(documentRefusalOf(error)).toEqual({ failure: 'unavailable', detail: 'this tunnel holds no network' })
  })

  it('says the document gave no reason when it refused with none, and reads nothing as the document\'s from a failure of the browser\'s own', async () => {
    const rig = rigWith()
    const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    await settle()
    rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: false })
    expect(documentRefusalOf(await pending.then(() => undefined, (rejected: unknown) => rejected))).toEqual({ failure: undefined, detail: undefined })
    rig.bridge.close()
    expect(documentRefusalOf(await rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal).then(() => undefined, (rejected: unknown) => rejected))).toBeUndefined()
    expect(documentRefusalOf(new Error('anything'))).toBeUndefined()
    expect(documentRefusalOf(null)).toBeUndefined()
  })

  it('waits for the document to register its opener, and answers unavailable when it never does', async () => {
    const rig = tunnelRig()
    const bridge = createTunnelBridge({ principal: PRINCIPAL, ...rig.deps })
    bridge.hostOpened()
    const pending = bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    const refused = expect(pending).rejects.toMatchObject({ code: 'unavailable' })
    await vi.advanceTimersByTimeAsync(TUNNEL_LIMITS.provideWaitMs + 1)

    await refused
    expect(rig.sent).toEqual([])

    const early = createTunnelBridge({ principal: PRINCIPAL, ...rig.deps })
    early.hostOpened()
    const waiting = early.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(500)
    early.receive({ type: 'ready', provides: [], tunnel: true })
    await settle()
    expect(rig.sent.at(-1)).toMatchObject({ type: 'tunnel-open' })
    early.close()
    await expect(waiting).rejects.toBeDefined()
  })

  it('counts the wait for the opener from when the host opened, not from when the bridge was made', async () => {
    const rig = tunnelRig()
    const bridge = createTunnelBridge({ principal: PRINCIPAL, ...rig.deps })
    await vi.advanceTimersByTimeAsync(4000)
    bridge.hostOpened()
    const pending = bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    await vi.advanceTimersByTimeAsync(10)
    bridge.receive({ type: 'ready', provides: [], tunnel: true })
    await settle()
    expect(rig.sent.at(-1)).toMatchObject({ type: 'tunnel-open' })
    bridge.close()
    await expect(pending).rejects.toBeDefined()
  })

  it('is refused when the host has no frame to take the port', async () => {
    const rig = tunnelRig({ frame: false })
    const bridge = createTunnelBridge({ principal: PRINCIPAL, ...rig.deps })
    bridge.receive({ type: 'ready', provides: [], tunnel: true })

    await expect(bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)).rejects.toMatchObject({ code: 'unavailable' })
    expect(rig.sent).toEqual([])
    expect(bridge.size()).toBe(0)
  })

  it('has no cap of its own: the server in front of it bounds what one tunnel carries', async () => {
    const rig = rigWith()
    const made = []
    for (let i = 0; i < 80; i++) made.push(await open(rig))
    expect(rig.bridge.size()).toBe(80)
    for (const stream of made) await stream.connection.close()
    expect(rig.bridge.size()).toBe(0)
  })

  it('says notFound or reset when the far end said no, and unreachable for any other refusal', async () => {
    for (const [failure, code] of [['notFound', 'notFound'], ['reset', 'reset'], ['timeout', 'unreachable'], ['unreachable', 'unreachable']] as const) {
      const rig = rigWith()
      const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
      await settle()
      rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: false, failure })
      await expect(pending).rejects.toMatchObject({ code })
    }
  })

  it('reads an answer for a stream that is not opening as nothing, and says so', async () => {
    const rig = rigWith()
    rig.bridge.receive({ type: 'tunnel-opened', id: 9, ok: true })
    const { id } = await open(rig)
    rig.bridge.receive({ type: 'tunnel-opened', id, ok: false })

    expect(rig.logged).toHaveLength(2)
    expect(rig.bridge.size()).toBe(1)
  })
})

describe('a stream that is no longer wanted, or never answered', () => {
  it('ends with a timeout when the open is not answered, and the port is closed', async () => {
    const rig = rigWith()
    const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)
    const refused = expect(pending).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(TUNNEL_LIMITS.openTimeoutMs + 1)

    await refused
    expect(rig.delivered.get(1)?.closedByMain()).toBe(true)
    expect(rig.bridge.size()).toBe(0)
  })

  it('ends when the asker leaves before the document answers, and an answer that comes later opens nothing', async () => {
    const rig = rigWith()
    const asker = new AbortController()
    const pending = rig.bridge.openThrough('example.test', 443, ISOLATION, asker.signal)
    const refused = expect(pending).rejects.toMatchObject({ code: 'closed' })
    await settle()
    asker.abort()

    await refused
    expect(rig.delivered.get(1)?.closedByMain()).toBe(true)
    rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: true })
    expect(rig.bridge.size()).toBe(0)
    expect(rig.logged).toHaveLength(1)
  })

  it('is refused at once for an asker that already left', async () => {
    const rig = rigWith()
    const asker = new AbortController()
    asker.abort()

    await expect(rig.bridge.openThrough('example.test', 443, ISOLATION, asker.signal)).rejects.toMatchObject({ code: 'closed' })
    expect(rig.sent).toEqual([])
  })

  it('does not end a quiet stream that owes nothing, however long it is quiet', async () => {
    const rig = rigWith()
    const { connection } = await open(rig)
    await vi.advanceTimersByTimeAsync(TUNNEL_LIMITS.idleTimeoutMs * 10)

    expect(rig.bridge.size()).toBe(1)
    const read = connection.read()
    await connection.close()
    await expect(read).resolves.toBeNull()
  })

  it('ends a stream whose document stays silent while bytes it was sent stay uncredited', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    hostEnd(ports, id)
    await connection.write(bytes(1000))
    await settle()
    const failed = connection.read()
    const refused = expect(failed).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(TUNNEL_LIMITS.idleTimeoutMs + 1)

    await refused
    expect(ports.closedByMain()).toBe(true)
    expect(rig.bridge.size()).toBe(0)
  })

  it('does not end a stream whose document keeps returning credit, though the transfer takes longer than the idle time', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    let received = 0
    host.onData((chunk) => { received += chunk.byteLength; host.reportConsumed(chunk.byteLength) })
    for (let round = 0; round < 6; round++) {
      await connection.write(bytes(1000))
      await vi.advanceTimersByTimeAsync(TUNNEL_LIMITS.idleTimeoutMs / 2)
    }

    expect(received).toBe(6000)
    expect(rig.bridge.size()).toBe(1)
  })
})

describe('the bytes of a stream', () => {
  it('goes to the document in frames no larger than the size of one, in order and whole', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    const frames: Uint8Array[] = []
    host.onData((chunk) => { frames.push(chunk); host.reportConsumed(chunk.byteLength) })
    const sent = Uint8Array.from({ length: 200_000 }, (_unused, index) => index % 251)
    await connection.write(sent)
    await settle(20)

    expect(frames.every((frame) => frame.byteLength <= TUNNEL_LIMITS.frameBytes)).toBe(true)
    expect(Buffer.concat(frames)).toEqual(Buffer.from(sent))
  })

  it('never has more than the window sent that the document has not taken, and goes on as it takes them', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    let received = 0
    host.onData((chunk) => { received += chunk.byteLength })
    let written = 0
    const writing = (async () => {
      for (let round = 0; round < 12; round++) { await connection.write(bytes(TUNNEL_LIMITS.frameBytes)); written += TUNNEL_LIMITS.frameBytes }
    })()
    await settle(50)

    expect(received).toBe(TUNNEL_LIMITS.windowBytes)
    expect(written).toBeLessThan(12 * TUNNEL_LIMITS.frameBytes)
    host.reportConsumed(received)
    await settle(50)
    expect(received).toBeGreaterThan(TUNNEL_LIMITS.windowBytes)
    host.reportConsumed(TUNNEL_LIMITS.windowBytes * 4)
    await settle(50)
    await writing
    expect(received).toBe(12 * TUNNEL_LIMITS.frameBytes)
  })

  it('comes from the document as it sends it, and the document\'s write is acknowledged only once the client has asked for more', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    const acknowledged: number[] = []
    const first = host.write(bytes(1000, 1)).then(() => { acknowledged.push(1) })
    await settle(20)
    expect(await connection.read()).toEqual(bytes(1000, 1))
    await settle(20)
    expect(acknowledged).toEqual([])

    const next = connection.read()
    await settle(20)
    await first
    expect(acknowledged).toEqual([1])
    const second = host.write(bytes(500, 2)).then(() => { acknowledged.push(2) })
    expect(await next).toEqual(bytes(500, 2))
    await settle(20)
    expect(acknowledged).toEqual([1])

    const ending = connection.read()
    await settle(20)
    await second
    expect(acknowledged).toEqual([1, 2])
    await connection.close()
    await expect(ending).resolves.toBeNull()
  })

  it('reads a clean end of the document\'s stream as the end of the connection, after what it sent', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    const wrote = host.write(bytes(10, 5))
    await settle(20)

    expect(await connection.read()).toEqual(bytes(10, 5))
    const next = connection.read()
    await wrote
    await host.endWrite()
    await expect(next).resolves.toBeNull()
    expect(rig.bridge.size()).toBe(1)
    await connection.close()
    expect(rig.bridge.size()).toBe(0)
  })

  it('ends the document\'s stream when the client closes, with an end frame', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    const ends: Array<unknown> = []
    host.onReadEnd((code) => { ends.push(code) })
    await connection.close()
    await settle(20)

    expect(ends).toEqual([undefined])
    expect(ports.closedByMain()).toBe(true)
    await expect(connection.write(bytes(1))).rejects.toMatchObject({ code: 'closed' })
  })

  it('ends with an error when the document aborts its stream, for the reader and for the writer', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    const ends: Array<unknown> = []
    host.onReadEnd((code) => { ends.push(code) })
    host.abortWrite()
    await settle(20)

    await expect(connection.read()).rejects.toMatchObject({ code: 'reset' })
    await expect(connection.write(bytes(1))).rejects.toMatchObject({ code: 'reset' })
    expect(ends).toEqual(['reset'])
    expect(rig.bridge.size()).toBe(0)
  })

  it('ends when the document\'s page closes its end of the port before it ended the stream', async () => {
    const rig = rigWith()
    const { connection, ports } = await open(rig)
    ports.closeFromHost()
    await settle(20)

    await expect(connection.read()).rejects.toMatchObject({ code: 'closed' })
    expect(rig.bridge.size()).toBe(0)
  })

  it('still reads what the document sent before it closed its end, when it ended the stream first', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    const wrote = host.write(bytes(10, 3))
    await settle(20)
    expect(await connection.read()).toEqual(bytes(10, 3))
    const next = connection.read()
    await wrote
    await host.endWrite()
    host.dispose()
    await settle(20)

    await expect(next).resolves.toBeNull()
  })
})

describe('a document that is hostile', () => {
  it('ends the stream that sends a frame larger than the size of one, without writing it', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    ports.postFromHost({ kind: 'write', handleId: String(id), chunk: bytes(TUNNEL_LIMITS.frameBytes + 1) })
    await settle(20)

    await expect(connection.read()).rejects.toMatchObject({ code: 'invalid' })
    expect(ports.closedByMain()).toBe(true)
    expect(rig.bridge.size()).toBe(0)
  })

  it('ends the stream that sends more than the window it was given, however small each frame is', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const frame = TUNNEL_LIMITS.frameBytes
    for (let sent = 0; sent <= TUNNEL_LIMITS.windowBytes; sent += frame) ports.postFromHost({ kind: 'write', handleId: String(id), chunk: bytes(frame) })
    await settle(30)

    await expect(connection.read()).rejects.toMatchObject({ code: 'limit' })
    expect(rig.bridge.size()).toBe(0)
  })

  it('ends the stream that sends a frame that is not one a stream may send', async () => {
    const rig = rigWith()
    const first = await open(rig)
    first.ports.postFromHost({ kind: 'datagram', handleId: String(first.id), data: bytes(4) })
    await settle(20)
    await expect(first.connection.read()).rejects.toMatchObject({ code: 'invalid' })

    const second = await open(rig)
    second.ports.postFromHost('a string')
    await settle(20)
    await expect(second.connection.read()).rejects.toMatchObject({ code: 'invalid' })

    const third = await open(rig)
    third.ports.postFromHost({ kind: 'write', handleId: 'someone else', chunk: bytes(4) })
    await settle(20)
    await expect(third.connection.read()).rejects.toMatchObject({ code: 'invalid' })
  })

  it('ends the stream that sends a chunk that is not bytes', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    ports.postFromHost({ kind: 'write', handleId: String(id), chunk: 'not bytes' })
    await settle(20)

    await expect(connection.read()).rejects.toMatchObject({ code: 'invalid' })
  })

  it('keeps the other streams of the host when one of them is ended', async () => {
    const rig = rigWith()
    const bad = await open(rig)
    const good = await open(rig)
    const host = hostEnd(good.ports, good.id)
    bad.ports.postFromHost({ kind: 'write', handleId: String(bad.id), chunk: bytes(TUNNEL_LIMITS.frameBytes + 1) })
    void host.write(bytes(8, 9))
    await settle(30)

    expect(await good.connection.read()).toEqual(bytes(8, 9))
    expect(rig.bridge.size()).toBe(1)
  })

  it('cannot make a stream more credit than it was sent', async () => {
    const rig = rigWith()
    const { connection, id, ports } = await open(rig)
    const host = hostEnd(ports, id)
    let received = 0
    host.onData((chunk) => { received += chunk.byteLength })
    host.reportConsumed(10 * TUNNEL_LIMITS.windowBytes)
    await settle(20)
    const writing = (async () => {
      for (let round = 0; round < 8; round++) await connection.write(bytes(TUNNEL_LIMITS.frameBytes))
    })()
    await settle(50)

    expect(received).toBe(TUNNEL_LIMITS.windowBytes)
    await connection.close()
    await writing.catch(() => undefined)
  })
})

describe('a host that goes', () => {
  it('ends every stream in the same turn, and the one still opening', async () => {
    const rig = rigWith()
    const one = await open(rig)
    const two = await open(rig)
    const opening = rig.bridge.openThrough('slow.test', 443, ISOLATION, new AbortController().signal)
    const refused = expect(opening).rejects.toMatchObject({ code: 'unavailable' })
    await settle()
    const reading = [one.connection.read(), two.connection.read()]
    const failed = reading.map(async (read) => await expect(read).rejects.toMatchObject({ code: 'unavailable' }))
    rig.bridge.close()
    await Promise.all([...failed, refused])

    expect(rig.bridge.size()).toBe(0)
    expect(one.ports.closedByMain() && two.ports.closedByMain()).toBe(true)
    await expect(one.connection.write(bytes(1))).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('opens nothing afterwards, and an answer that arrives after it opens nothing either', async () => {
    const rig = rigWith()
    rig.bridge.close()
    rig.bridge.receive({ type: 'tunnel-opened', id: 1, ok: true })

    await expect(rig.bridge.openThrough('example.test', 443, ISOLATION, new AbortController().signal)).rejects.toMatchObject({ code: 'unavailable' })
    expect(rig.sent).toEqual([])
  })

  it('is closed once, however many times it is told', () => {
    const rig = rigWith()
    rig.bridge.close()
    rig.bridge.close()

    expect(rig.bridge.size()).toBe(0)
  })
})

describe('what the channel sends the bridge', () => {
  it('reads a ready that registers the opener and an answer, and nothing else', () => {
    const rig = tunnelRig()
    const bridge: TunnelBridge = createTunnelBridge({ principal: PRINCIPAL, ...rig.deps })
    bridge.receive('not a message')
    bridge.receive({ type: 'reply', id: 1, ok: true, value: 1 })
    bridge.receive({ type: 'ready', provides: [] })

    expect(rig.sent).toEqual([])
    expect(bridge.size()).toBe(0)
  })
})
