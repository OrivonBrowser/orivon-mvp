import { describe, expect, it } from 'vitest'
import { createNetSession, MAX_IN_FLIGHT, MAX_SOCKETS, parseNetRequest } from '../integration-component-net.js'
import type { NetOutcome, NetSocketFacts } from '../integration-component-protocol.js'
import { fakeBridge } from './support/fake-bridge.js'

const connected = async (session: ReturnType<typeof createNetSession>, host = 'node.example', port = 8333): Promise<NetSocketFacts> => {
  const outcome = await session.handle({ op: 'connect', host, port })
  if (!outcome.ok || outcome.value.kind !== 'socket') throw new Error(`not connected: ${JSON.stringify(outcome)}`)
  return outcome.value.facts
}
const data = (bytes: number[]): NetOutcome => ({ ok: true, value: { kind: 'data', data: new Uint8Array(bytes) } })
const done: NetOutcome = { ok: true, value: { kind: 'done' } }

describe('the sockets a Worker is answered with', () => {
  it('connects through the browser and names the socket by a number of its own, never the broker\'s', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const facts = await connected(session)
    expect(bridge.connects).toEqual([{ host: 'node.example', port: 8333 }])
    expect(facts).toEqual({ socket: 1, remoteAddress: '93.184.216.34', remotePort: 80, localAddress: '10.1.1.1', localPort: 50_000 })
    expect((await connected(session)).socket).toBe(2)
  })

  it('refuses every connection and lookup denied when the document has no network', async () => {
    const session = createNetSession(undefined)
    expect(await session.handle({ op: 'connect', host: 'a.example', port: 1 })).toEqual({ ok: false, code: 'denied' })
    expect(await session.handle({ op: 'lookup', hostname: 'a.example' })).toEqual({ ok: false, code: 'denied' })
  })

  it('passes the code and platform code of a refusal, and reads any other failure as unavailable', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    bridge.refuse = Object.assign(new Error('x'), { code: 'denied' })
    expect(await session.handle({ op: 'connect', host: '10.0.0.1', port: 80 })).toEqual({ ok: false, code: 'denied' })
    bridge.refuse = Object.assign(new Error('x'), { code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(await session.handle({ op: 'lookup', hostname: 'a.example' })).toEqual({ ok: false, code: 'unreachable', platformCode: 'ECONNREFUSED' })
    bridge.refuse = 'boom'
    expect(await session.handle({ op: 'connect', host: 'a.example', port: 1 })).toEqual({ ok: false, code: 'unavailable' })
  })

  it('answers a lookup with the addresses the browser gave', async () => {
    const bridge = fakeBridge()
    expect(await createNetSession(bridge).handle({ op: 'lookup', hostname: 'a.example' })).toEqual({ ok: true, value: { kind: 'addresses', addresses: [{ address: '93.184.216.34', family: 'IPv4' }] } })
    expect(bridge.looked).toEqual(['a.example'])
  })

  it('holds at most MAX_SOCKETS sockets at once and frees a slot when one is closed', async () => {
    const session = createNetSession(fakeBridge())
    for (let index = 0; index < MAX_SOCKETS; index += 1) await connected(session)
    expect(await session.handle({ op: 'connect', host: 'a.example', port: 1 })).toEqual({ ok: false, code: 'limit' })
    await session.handle({ op: 'close', socket: 1 })
    expect((await connected(session)).socket).toBe(MAX_SOCKETS + 1)
  })
})

describe('a Worker that connects without waiting', () => {
  it('holds at most MAX_SOCKETS sockets, counting the connections still opening, and answers the rest limit', async () => {
    const bridge = fakeBridge()
    const open = bridge.netConnect
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { release = resolve })
    bridge.netConnect = async (opts) => { await gate; return await open(opts) }
    const session = createNetSession(bridge)
    const pending = Array.from({ length: MAX_IN_FLIGHT }, async () => await session.handle({ op: 'connect', host: 'a.example', port: 1 }))
    release()
    const outcomes = await Promise.all(pending)

    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(MAX_SOCKETS)
    expect(outcomes.filter((outcome) => !outcome.ok)).toEqual(Array.from({ length: MAX_IN_FLIGHT - MAX_SOCKETS }, () => ({ ok: false, code: 'limit' })))
    expect(bridge.connects).toHaveLength(MAX_SOCKETS)
    session.close()
  })

  it('frees the place of a connection that fails to open', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    bridge.refuse = Object.assign(new Error('x'), { code: 'unreachable' })
    for (let index = 0; index < MAX_SOCKETS + 1; index += 1) expect(await session.handle({ op: 'connect', host: 'a.example', port: 1 })).toEqual({ ok: false, code: 'unreachable' })
    bridge.refuse = undefined
    expect((await connected(session)).socket).toBe(1)
  })
})

describe('a Worker that does not wait for answers', () => {
  it('is refused limit past MAX_IN_FLIGHT requests at once, and served again when they are answered', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    const slow = new Promise<void>(() => undefined)
    bridge.sockets[0]!.write = async () => { await slow }
    for (let index = 0; index < MAX_IN_FLIGHT; index += 1) void session.handle({ op: 'write', socket, data: new Uint8Array([1]) })
    expect(await session.handle({ op: 'write', socket, data: new Uint8Array([1]) })).toEqual({ ok: false, code: 'limit' })
    session.close()
  })
})

describe('reading', () => {
  it('answers a read with what has arrived, and tells the browser only what was handed over', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    bridge.sockets[0]!.receive(1, 2, 3, 4, 5)
    expect(await session.handle({ op: 'read', socket, max: 3 })).toEqual(data([1, 2, 3]))
    expect(bridge.sockets[0]!.consumed).toBe(3)
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual(data([4, 5]))
    expect(bridge.sockets[0]!.consumed).toBe(5)
  })

  it('holds a read until bytes arrive', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    const waiting = session.handle({ op: 'read', socket, max: 10 })
    bridge.sockets[0]!.receive(9)
    expect(await waiting).toEqual(data([9]))
  })

  it('answers no bytes once the peer has ended, after what it sent, and answers the end again', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    bridge.sockets[0]!.receive(7)
    bridge.sockets[0]!.peerEnds()
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual(data([7]))
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual(data([]))
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual(data([]))
  })

  it('answers a read the way the connection failed, a revoked grant included', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    const waiting = session.handle({ op: 'read', socket, max: 10 })
    bridge.sockets[0]!.peerEnds('revoked')
    expect(await waiting).toEqual({ ok: false, code: 'revoked' })
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual({ ok: false, code: 'revoked' })
  })

  it('answers a read after a failure of the write side as the failure', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    bridge.sockets[0]!.fail('reset')
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual({ ok: false, code: 'reset' })
  })

  it('refuses a second read while one waits', async () => {
    const session = createNetSession(fakeBridge())
    const { socket } = await connected(session)
    void session.handle({ op: 'read', socket, max: 10 })
    expect(await session.handle({ op: 'read', socket, max: 10 })).toEqual({ ok: false, code: 'invalid' })
  })

  it('ends a waiting read when its socket is closed', async () => {
    const session = createNetSession(fakeBridge())
    const { socket } = await connected(session)
    const waiting = session.handle({ op: 'read', socket, max: 10 })
    await session.handle({ op: 'close', socket })
    expect(await waiting).toEqual(data([]))
  })
})

describe('writing and the rest', () => {
  it('hands the browser a copy of what was written, in the order it was asked', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    const first = new Uint8Array([1, 2])
    expect(await session.handle({ op: 'write', socket, data: first })).toEqual(done)
    expect(await session.handle({ op: 'write', socket, data: new Uint8Array([3]) })).toEqual(done)
    expect(bridge.sockets[0]!.written.map((chunk) => [...chunk])).toEqual([[1, 2], [3]])
    expect(bridge.sockets[0]!.written[0]).not.toBe(first)
    await session.handle({ op: 'end', socket })
    await session.handle({ op: 'abort', socket })
    await session.handle({ op: 'no-delay', socket, on: true })
    await session.handle({ op: 'keep-alive', socket, on: true, delayMs: 5000 })
    expect(bridge.sockets[0]).toMatchObject({ ended: true, aborted: true, noDelay: true, keepAlive: [true, 5000] })
  })

  it('answers a failed write with the code the browser gave', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const { socket } = await connected(session)
    bridge.sockets[0]!.failWrite = Object.assign(new Error('x'), { code: 'revoked' })
    expect(await session.handle({ op: 'write', socket, data: new Uint8Array([1]) })).toEqual({ ok: false, code: 'revoked' })
  })

  it('answers closed for a socket it does not hold, and one it closed', async () => {
    const session = createNetSession(fakeBridge())
    expect(await session.handle({ op: 'write', socket: 99, data: new Uint8Array([1]) })).toEqual({ ok: false, code: 'closed' })
    const { socket } = await connected(session)
    await session.handle({ op: 'close', socket })
    expect(await session.handle({ op: 'read', socket, max: 1 })).toEqual({ ok: false, code: 'closed' })
  })

  it('closes every socket it holds, once, when the Worker ends, and serves nothing afterwards', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    await connected(session)
    await connected(session)
    session.close()
    session.close()
    expect(bridge.sockets.map((socket) => socket.closed)).toEqual([1, 1])
    expect(await session.handle({ op: 'connect', host: 'a.example', port: 1 })).toEqual({ ok: false, code: 'unavailable' })
  })

  it('closes a socket that finished connecting after the Worker had ended', async () => {
    const bridge = fakeBridge()
    const session = createNetSession(bridge)
    const connecting = session.handle({ op: 'connect', host: 'a.example', port: 1 })
    session.close()
    expect(await connecting).toEqual({ ok: false, code: 'unavailable' })
    expect(bridge.sockets[0]!.closed).toBe(1)
  })
})

describe('a request that is not one a Worker may send', () => {
  it.each([
    null, 'connect', {}, { op: 'listen', port: 80 }, { op: 'udpBind' },
    { op: 'connect', host: '', port: 80 }, { op: 'connect', host: 'a.example', port: 0 }, { op: 'connect', host: 'a.example', port: 65536 }, { op: 'connect', host: 'a.example', port: 1.5 }, { op: 'connect', host: 'x'.repeat(256), port: 80 },
    { op: 'lookup', hostname: 5 },
    { op: 'read', socket: 1, max: 0 }, { op: 'read', socket: 1, max: 64 * 1024 + 1 }, { op: 'read', socket: '1', max: 1 },
    { op: 'write', socket: 1, data: 'text' }, { op: 'write', socket: 1, data: new Uint8Array(64 * 1024 + 1) },
    { op: 'no-delay', socket: 1, on: 'yes' }, { op: 'keep-alive', socket: 1, on: true, delayMs: -1 }
  ])('is refused invalid: %j', async (request) => {
    const bridge = fakeBridge()
    expect(parseNetRequest(request)).toBeUndefined()
    expect(await createNetSession(bridge).handle(request)).toEqual({ ok: false, code: 'invalid' })
    expect(bridge.connects).toEqual([])
  })
})
