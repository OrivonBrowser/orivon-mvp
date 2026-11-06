// A Worker's orivon.* over a MessagePort: the page-side server against a fake
// orivon, the Worker-side client on the other end of a real MessageChannel.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrivonClient } from '../orivon-client.js'
import { type OrivonServer, type RunSpawnSync, serveOrivon } from '../orivon-server.js'
import { createChannelBuffer, decodeReply } from '../sync-channel.js'

interface FakeHandle { id: string, closed: Promise<void>, close: () => Promise<void>, closedCount: () => number }

function fakeHandle (id: string, extra: Record<string, unknown> = {}): FakeHandle & Record<string, unknown> {
  let resolve: () => void = () => {}
  let count = 0
  const closed = new Promise<void>((done) => { resolve = done })
  return { id, closed, close: async () => { count++; resolve() }, closedCount: () => count, ...extra }
}

/** What the page's `orivon.use` answers for one code: frozen, no prototype, `code` and its functions, as src/preload/surface/main-world-socket.ts builds it. */
function codeHandle (code: string, functions: Record<string, (...args: unknown[]) => Promise<unknown>>): Record<string, unknown> {
  return Object.freeze(Object.assign(Object.create(null) as Record<string, unknown>, { code }, functions))
}

let server: OrivonServer | undefined
let channel: MessageChannel | undefined

afterEach(async () => {
  await server?.dispose()
  channel?.port2.close()
  server = undefined
})

type Method = (...args: unknown[]) => Promise<unknown>

function connect (orivon: object): { fs: Record<'readFile' | 'stat' | 'missing' | 'toString' | 'open' | 'readFileSync', Method>, net: Record<'connect' | 'listen', Method> } {
  channel = new MessageChannel()
  server = serveOrivon(channel.port1, orivon)
  return createOrivonClient(channel.port2) as never
}

describe('calls', () => {
  it('makes a namespace call on the page and returns its value', async () => {
    const client = connect({ fs: { readFile: async (path: string) => new TextEncoder().encode(`contents of ${path}`) } })
    expect(new TextDecoder().decode(await client.fs.readFile('a.txt') as Uint8Array)).toBe('contents of a.txt')
  })

  it('forwards orivon.site and orivon.app paths to the page\'s one object, as two proxies in a Worker', async () => {
    const app = { manifest: async () => ({ id: 'the-site' }) }
    const client = connect({ app, site: app }) as unknown as { app: { manifest: Method }, site: { manifest: Method } }
    expect(await client.site.manifest()).toEqual({ id: 'the-site' })
    expect(await client.app.manifest()).toEqual({ id: 'the-site' })
    expect(client.site).not.toBe(client.app)
  })

  it('rethrows the page\'s error with its code and platformCode, so the shim maps it as it would on the page', async () => {
    const client = connect({ fs: { stat: async () => { throw Object.assign(new Error('nope'), { name: 'OrivonError', code: 'internal', platformCode: 'EISDIR' }) } } })
    await expect(client.fs.stat('x')).rejects.toMatchObject({ name: 'OrivonError', code: 'internal', platformCode: 'EISDIR', message: 'nope' })
  })

  it('names a method the page\'s orivon does not have, and never reaches an inherited one', async () => {
    const client = connect({ fs: {} })
    await expect(client.fs.missing()).rejects.toThrow(/orivon has no method fs.missing/)
    await expect(client.fs.toString()).rejects.toThrow(/orivon has no method fs.toString/)
  })

  it('serves its own orivon to a child of its own, so a call from that child reaches the page', async () => {
    // A Worker that spawns a program serves the Worker's client as that program's orivon.
    const inner = connect({ fs: { mkdir: async (path: string) => `made ${path}` } })
    const nested = new MessageChannel()
    const nestedServer = serveOrivon(nested.port1, inner)
    try {
      const grandchild = createOrivonClient(nested.port2) as unknown as { fs: { mkdir: Method, toString: Method } }
      expect(await grandchild.fs.mkdir('/data')).toBe('made /data')
      // The page's own-property check still decides: an inherited member is refused there.
      await expect(grandchild.fs.toString()).rejects.toThrow(/orivon has no method fs.toString/)
    } finally {
      await nestedServer.dispose()
      nested.port2.close()
    }
  })

  it('refuses readFileSync by name without shared memory, and is never mistaken for a promise', async () => {
    // A Worker of an app that is not cross-origin isolated has no SharedArrayBuffer to block on.
    vi.stubGlobal('SharedArrayBuffer', undefined)
    const client = connect({ fs: {} })
    vi.unstubAllGlobals()
    expect(() => (client.fs.readFileSync as unknown as () => void)()).toThrow(/not available in a Worker of an app that is not cross-origin isolated/)
    expect((client as { then?: unknown }).then).toBeUndefined()
    expect(await Promise.resolve(client.fs)).toBeDefined()
  })
})

describe('handles', () => {
  it('calls a returned handle\'s methods by number, and resolves its closed when the page\'s does', async () => {
    const file = fakeHandle('f1', { read: async ({ length }: { length: number }) => new Uint8Array(length).fill(7) })
    const client = connect({ fs: { open: async () => file } })
    const handle = await client.fs.open('a', 'r') as { id: string, closed: Promise<void>, read: Method, close: Method }
    expect(handle.id).toBe('f1')
    expect(await handle.read({ position: 0, length: 3 })).toEqual(new Uint8Array([7, 7, 7]))
    await handle.close()
    await expect(handle.closed).resolves.toBeUndefined()
    await expect(handle.read({ position: 0, length: 1 })).rejects.toMatchObject({ code: 'closed' })
  })

  it('transfers a socket\'s byte streams to the Worker whole, and copies its plain fields', async () => {
    const readable = new ReadableStream<Uint8Array>({ start: (controller) => { controller.enqueue(new Uint8Array([1, 2])); controller.close() } })
    const written: Uint8Array[] = []
    const writable = new WritableStream<Uint8Array>({ write: (chunk) => { written.push(chunk) } })
    const socket = fakeHandle('s1', { readable, writable, remoteAddress: '1.2.3.4', remotePort: 443 })
    const client = connect({ net: { connect: async () => socket } })
    const remote = await client.net.connect({ host: 'x', port: 443 }) as { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array>, remotePort: number }
    expect(remote.remotePort).toBe(443)
    expect((await remote.readable.getReader().read()).value).toEqual(new Uint8Array([1, 2]))
    const writer = remote.writable.getWriter()
    await writer.write(new Uint8Array([9]))
    await writer.close()
    await vi.waitFor(() => { expect(written).toEqual([new Uint8Array([9])]) })
  })

  it('pumps a server\'s connections one handle at a time, since a stream of handles cannot be transferred', async () => {
    const accepted = fakeHandle('c1', { remotePort: 5555 })
    const connections = new ReadableStream({ start: (controller) => { controller.enqueue(accepted); controller.close() } })
    const client = connect({ net: { listen: async () => fakeHandle('l1', { connections, localPort: 8080 }) } })
    const listener = await client.net.listen({ port: 8080 }) as { connections: ReadableStream<{ id: string, remotePort: number }>, localPort: number }
    const reader = listener.connections.getReader()
    const first = await reader.read()
    expect(first.value).toMatchObject({ id: 'c1', remotePort: 5555 })
    expect((await reader.read()).done).toBe(true)
  })

  it('keeps a handle\'s platformCode when its closed rejects, as a socket reset carries it', async () => {
    let fail: (error: unknown) => void = () => {}
    const socket = { id: 's2', closed: new Promise<void>((_resolve, reject) => { fail = reject }), close: async () => {} }
    const client = connect({ net: { connect: async () => socket } })
    const remote = await client.net.connect({}) as { closed: Promise<void> }
    fail(Object.assign(new Error('reset'), { name: 'OrivonError', code: 'reset', platformCode: 'ECONNRESET' }))
    await expect(remote.closed).rejects.toMatchObject({ code: 'reset', platformCode: 'ECONNRESET' })
  })

  it('closes a handle whose call finishes after the Worker is gone, which nobody is left to close', async () => {
    const socket = fakeHandle('late')
    let answer: (() => void) | undefined
    const client = connect({ net: { connect: async () => await new Promise((resolve) => { answer = () => { resolve(socket) } }) } })
    void client.net.connect({ host: 'x', port: 443 }).catch(() => {})
    await vi.waitFor(() => { expect(answer).toBeDefined() })

    await server?.dispose()
    server = undefined
    answer?.()

    await vi.waitFor(() => { expect(socket.closedCount()).toBe(1) })
  })

  it('closes every handle the Worker still holds when it is disposed', async () => {
    const file = fakeHandle('f2')
    const client = connect({ fs: { open: async () => file } })
    await client.fs.open('a', 'r')
    await server?.dispose()
    server = undefined
    expect(file.closedCount()).toBe(1)
  })
})

describe('orivon.use from a Worker', () => {
  type Use = (codes: string | readonly string[], options?: unknown) => Promise<unknown>
  const scoreHandle = (calls: unknown[][] = []): Record<string, unknown> => codeHandle('WEB3_SCORE_0_1', {
    websiteScore: async (...args) => { calls.push(args); return { provider: 'p', level: 3 } }
  })
  const connectUse = (use: (...args: unknown[]) => Promise<unknown>): { use: Use } => connect({ use }) as unknown as { use: Use }

  it('is a call at the top of the Worker\'s orivon, the same function every time, and never a thenable', async () => {
    const client = connectUse(async () => [])
    expect(typeof client.use).toBe('function')
    expect(client.use).toBe(client.use)
    expect((client.use as unknown as { then?: unknown }).then).toBeUndefined()
    expect(await Promise.resolve(client.use)).toBe(client.use)
    expect(Object.getOwnPropertyDescriptor(client, 'use')?.value).toBe(client.use)
  })

  it('sends the codes and the options, and returns a list of frozen handles with no prototype whose functions call the page', async () => {
    const calls: unknown[][] = []
    const asked: unknown[][] = []
    const client = connectUse(async (...args) => { asked.push(args); return Object.freeze([scoreHandle(calls), null]) })
    const list = await client.use(['WEB3_SCORE_0_1', 'BTC_NET_0_1'], { groups: ['read'] }) as Array<Record<string, unknown> | null>
    expect(asked).toEqual([[['WEB3_SCORE_0_1', 'BTC_NET_0_1'], { groups: ['read'] }]])
    expect(Object.isFrozen(list)).toBe(true)
    expect(list[1]).toBeNull()
    const handle = list[0] as Record<string, (...args: unknown[]) => Promise<unknown>>
    expect(Object.getPrototypeOf(handle)).toBeNull()
    expect(Object.isFrozen(handle)).toBe(true)
    expect(Object.keys(handle).sort()).toEqual(['code', 'websiteScore'])
    expect(handle.code).toBe('WEB3_SCORE_0_1')
    expect(await handle.websiteScore?.('ipfs://x', 2)).toEqual({ provider: 'p', level: 3 })
    expect(calls).toEqual([['ipfs://x', 2]])
  })

  it('resolves one handle for one code and null for a code nothing answers, and a handle is never mistaken for a promise', async () => {
    const client = connectUse(async (code) => code === 'WEB3_SCORE_0_1' ? scoreHandle() : null)
    const handle = await client.use('WEB3_SCORE_0_1') as Record<string, unknown>
    expect(handle.code).toBe('WEB3_SCORE_0_1')
    expect(handle.then).toBeUndefined()
    expect(handle.closed).toBeUndefined()
    expect(handle.close).toBeUndefined()
    expect(await Promise.resolve(handle)).toBe(handle)
    expect(await client.use('BTC_NET_0_1')).toBeNull()
  })

  it('rejects with the page\'s code, as any other call does', async () => {
    const client = connectUse(async () => { throw Object.assign(new Error('Not now'), { name: 'OrivonError', code: 'denied' }) })
    await expect(client.use(['WEB3_SCORE_0_1'])).rejects.toMatchObject({ code: 'denied' })
  })

  it('answers a handle\'s function that fails with the page\'s error, and refuses a member that is not a function of the handle', async () => {
    const client = connectUse(async () => codeHandle('WEB3_SCORE_0_1', { websiteScore: async () => { throw Object.assign(new Error('gone'), { name: 'OrivonError', code: 'unavailable' }) } }))
    const handle = await client.use('WEB3_SCORE_0_1') as Record<string, Method>
    await expect(handle.websiteScore?.()).rejects.toMatchObject({ code: 'unavailable' })

    // A Worker's own message can name any member: the page calls only a function the handle has.
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, { use: async () => scoreHandle() })
    const replies: Array<Record<string, unknown>> = []
    channel.port2.onmessage = (event: MessageEvent<Record<string, unknown>>) => { replies.push(event.data) }
    channel.port2.postMessage({ path: ['use'], args: ['WEB3_SCORE_0_1'], id: 1 })
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    const id = (replies[0] as { value: { __orivonHandle: number } }).value.__orivonHandle
    for (const [index, method] of ['code', 'constructor', '__proto__', 'close', 'missing'].entries()) {
      channel.port2.postMessage({ handle: id, method, args: [], id: 2 + index })
    }
    await vi.waitFor(() => { expect(replies).toHaveLength(6) })
    expect(replies.slice(1).every((reply) => reply.ok === false)).toBe(true)
  })

  it('describes a code handle as one that never closes, and gives the same number to every handle that looks the same', async () => {
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, { use: async (code: string) => code === 'BTC_NET_0_1' ? codeHandle(code, { getUTXOs: async () => [] }) : scoreHandle() })
    const replies: Array<{ id: number, value: { __orivonHandle: number, methods: string[], code?: true, data: unknown, pumped: unknown } }> = []
    channel.port2.onmessage = (event: MessageEvent<(typeof replies)[number]>) => { replies.push(event.data) }
    const ask = (code: string, id: number): void => { channel?.port2.postMessage({ path: ['use'], args: [code], id }) }
    for (let id = 1; id <= 50; id++) ask('WEB3_SCORE_0_1', id)
    ask('BTC_NET_0_1', 51)
    await vi.waitFor(() => { expect(replies).toHaveLength(51) })
    const scores = new Set(replies.filter((reply) => reply.id <= 50).map((reply) => reply.value.__orivonHandle))
    expect([...scores]).toHaveLength(1)
    const score = replies.find((reply) => reply.id === 1)
    expect(score?.value).toEqual({ __orivonHandle: [...scores][0], methods: ['websiteScore'], code: true, data: { code: 'WEB3_SCORE_0_1' }, pumped: {} })
    const utxo = replies.find((reply) => reply.id === 51)
    expect(utxo?.value.__orivonHandle).not.toBe([...scores][0])
    expect(utxo?.value.methods).toEqual(['getUTXOs'])
  })

  it('answers a function of a code that streams its result as unavailable, and ends the stream it was given', async () => {
    const cancel = vi.fn()
    const stream = Object.freeze(Object.assign(Object.create(null) as Record<PropertyKey, unknown>, { result: Promise.resolve(1), cancel, [Symbol.asyncIterator]: () => ({}) }))
    const client = connectUse(async () => codeHandle('STREAM_0_1', { watch: async () => stream }))
    const handle = await client.use('STREAM_0_1') as Record<string, Method>

    await expect(handle.watch?.()).rejects.toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('releases a code handle with the port: nothing is closed, even by a function named close', async () => {
    const close = vi.fn(async () => undefined)
    const client = connectUse(async () => codeHandle('WEB3_SCORE_0_1', { websiteScore: async () => 1, close }))
    await client.use('WEB3_SCORE_0_1')
    await server?.dispose()
    server = undefined
    expect(close).not.toHaveBeenCalled()
  })

  it('does not keep a forked child alive: a handle holds no activity, only its calls do', async () => {
    const activity = { ref: vi.fn(), unref: vi.fn() }
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, { use: async () => scoreHandle() })
    const client = createOrivonClient(channel.port2, activity) as unknown as { use: Use }
    const handle = await client.use('WEB3_SCORE_0_1') as Record<string, Method>
    expect(activity.ref.mock.calls.length).toBe(activity.unref.mock.calls.length)
    await handle.websiteScore?.('x')
    expect(activity.ref.mock.calls.length).toBe(activity.unref.mock.calls.length)
  })

  it('relays through a Worker that serves its own orivon to a child: the handle crosses both hops', async () => {
    const calls: unknown[][] = []
    const inner = connect({ use: async () => Object.freeze([scoreHandle(calls)]) })
    const nested = new MessageChannel()
    const nestedServer = serveOrivon(nested.port1, inner)
    try {
      const grandchild = createOrivonClient(nested.port2) as unknown as { use: Use }
      const relayed = await grandchild.use(['WEB3_SCORE_0_1']) as Array<Record<string, Method>>
      expect(Object.isFrozen(relayed)).toBe(true)
      const [handle] = relayed
      expect(Object.isFrozen(handle)).toBe(true)
      expect(await handle?.websiteScore?.('a')).toEqual({ provider: 'p', level: 3 })
      expect(calls).toEqual([['a']])
    } finally {
      await nestedServer.dispose()
      nested.port2.close()
    }
  })

  it('has no synchronous twin: a Worker cannot block on the question', () => {
    const client = connect({}) as unknown as Record<symbol, Record<string, unknown> | undefined>
    const twin = client[Symbol.for('orivon.synchronous')]
    expect(twin).toBeDefined()
    expect(twin?.use).toBeUndefined()
  })
})

describe('orivon.pay from a Worker', () => {
  type Pay = (request: unknown) => Promise<Record<string, unknown>>
  const REQUEST = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: '0x52908400098527886E0F7030069857D2E4169EE7' }] }
  const RECEIPT = Object.freeze({ accepted: 0, txid: '0xabc' })
  const DENIED = 'orivon.pay: the payment was not made'

  /** A payment as the page's `orivon.pay` builds it: frozen, with `done` and `closed` live promises, and a `close` that only releases the view. */
  interface Payment { readonly handle: Record<string, unknown>, end: (receipt: unknown) => void, decline: () => void, closeCalls: () => number, statusCalls: () => number }
  function payment (): Payment {
    let end: (receipt: unknown) => void = () => {}
    let decline: () => void = () => {}
    let closeCalls = 0
    let statusCalls = 0
    const done = new Promise<unknown>((resolve, reject) => { end = resolve; decline = () => { reject(Object.assign(new Error(DENIED), { name: 'OrivonError', code: 'denied' })) } })
    done.catch(() => {})
    let release: () => void = () => {}
    const closed = new Promise<void>((resolve) => { release = resolve })
    const handle = Object.freeze({
      id: 'pay_0123456789abcdef0123456789abcdef',
      status: async () => { statusCalls++; return 'asking' },
      done,
      closed,
      close: async () => { closeCalls++; release() }
    })
    return { handle, end, decline, closeCalls: () => closeCalls, statusCalls: () => statusCalls }
  }
  const connectPay = (pay: (...args: unknown[]) => Promise<unknown>): { pay: Pay } => connect({ pay }) as unknown as { pay: Pay }

  it('is a call at the top of the Worker\'s orivon, the same function every time, and never a thenable', async () => {
    const client = connectPay(async () => payment().handle)
    expect(typeof client.pay).toBe('function')
    expect(client.pay).toBe(client.pay)
    expect((client.pay as unknown as { then?: unknown }).then).toBeUndefined()
    expect(await Promise.resolve(client.pay)).toBe(client.pay)
    expect(Object.getOwnPropertyDescriptor(client, 'pay')?.value).toBe(client.pay)
  })

  it('sends the request, and resolves a handle whose done settles with the receipt when the page\'s does', async () => {
    const asked: unknown[][] = []
    const page = payment()
    const client = connectPay(async (...args) => { asked.push(args); return page.handle })
    const handle = await client.pay(REQUEST)
    expect(asked).toEqual([[REQUEST]])
    expect(handle.id).toBe('pay_0123456789abcdef0123456789abcdef')
    expect(await (handle.status as Method)()).toBe('asking')
    expect(handle.done).toBeInstanceOf(Promise)
    let settled = false
    void (handle.done as Promise<unknown>).then(() => { settled = true })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    page.end(RECEIPT)
    await expect(handle.done).resolves.toEqual({ accepted: 0, txid: '0xabc' })
  })

  it('rejects done in the Worker with the page\'s code and message when the payment ends denied', async () => {
    const page = payment()
    const client = connectPay(async () => page.handle)
    const handle = await client.pay(REQUEST)
    page.decline()
    await expect(handle.done).rejects.toMatchObject({ name: 'OrivonError', code: 'denied', message: DENIED })
    const error = await (handle.done as Promise<unknown>).catch((caught: unknown) => caught as Record<string, unknown>) as Record<string, unknown>
    expect(Object.keys(error).sort()).toEqual(['code', 'name'])
  })

  it('leaves a Worker that never reads done standing when the payment is declined', async () => {
    const unhandled: unknown[] = []
    const watch = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', watch)
    try {
      const page = payment()
      const client = connectPay(async () => page.handle)
      await client.pay(REQUEST)
      page.decline()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', watch)
    }
  })

  it('describes the promise as an awaited name, outside the data, and keeps closed on its own message path', async () => {
    channel = new MessageChannel()
    const page = payment()
    server = serveOrivon(channel.port1, { pay: async () => page.handle })
    const replies: Array<Record<string, unknown>> = []
    channel.port2.onmessage = (event: MessageEvent<Record<string, unknown>>) => { replies.push(event.data) }
    channel.port2.postMessage({ path: ['pay'], args: [REQUEST], id: 1 })
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    const descriptor = (replies[0] as { value: { __orivonHandle: number, methods: string[], data: Record<string, unknown>, awaited?: string[] } }).value
    expect(descriptor.awaited).toEqual(['done'])
    expect(descriptor.methods.sort()).toEqual(['close', 'status'])
    expect(descriptor.data).toEqual({ id: 'pay_0123456789abcdef0123456789abcdef' })
    page.end(RECEIPT)
    channel.port2.postMessage({ handle: descriptor.__orivonHandle, awaited: 'done', id: 2 })
    await vi.waitFor(() => { expect(replies.some((reply) => reply.id === 2)).toBe(true) })
    expect(replies.find((reply) => reply.id === 2)).toEqual({ id: 2, ok: true, value: { accepted: 0, txid: '0xabc' } })
    expect(replies.some((reply) => reply.closed === descriptor.__orivonHandle)).toBe(false)
    await (page.handle.close as () => Promise<void>)()
    await vi.waitFor(() => { expect(replies.some((reply) => reply.closed === descriptor.__orivonHandle)).toBe(true) })
  })

  it('serves only the awaited names it recorded when it described the handle, and reads nothing live for any other name a Worker sends', async () => {
    let reads = 0
    const handle: Record<string, unknown> = { id: 'p1', close: async () => {}, done: Promise.resolve('receipt') }
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, { pay: async () => handle })
    const replies: Array<Record<string, unknown>> = []
    channel.port2.onmessage = (event: MessageEvent<Record<string, unknown>>) => { replies.push(event.data) }
    channel.port2.postMessage({ path: ['pay'], args: [], id: 1 })
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    const id = (replies[0] as { value: { __orivonHandle: number } }).value.__orivonHandle
    Object.defineProperty(handle, 'sneaky', { enumerable: false, get: () => { reads++; return Promise.resolve('leak') } })
    handle['later'] = Promise.resolve('added after the description')
    for (const [index, name] of ['sneaky', 'later', 'id', 'close', 'closed', 'constructor', '__proto__', 'then', 'missing'].entries()) {
      channel.port2.postMessage({ handle: id, awaited: name, id: 2 + index })
    }
    await vi.waitFor(() => { expect(replies).toHaveLength(10) })
    expect(replies.slice(1).every((reply) => reply.ok === false)).toBe(true)
    expect(reads).toBe(0)
    channel.port2.postMessage({ handle: id, awaited: 'done', id: 20 })
    await vi.waitFor(() => { expect(replies.find((reply) => reply.id === 20)).toEqual({ id: 20, ok: true, value: 'receipt' }) })
  })

  it('refuses a handle with an awaited property to a synchronous call, and closes it', async () => {
    const page = payment()
    expect(await syncReply({ pay: async () => page.handle }, ['pay'])).toMatchObject({ ok: false, error: { name: 'OrivonShimError', reason: 'not-applicable' } })
    expect(page.closeCalls()).toBe(1)
  })

  it('refuses a synchronous request for an awaited name', async () => {
    const page = payment()
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, { pay: async () => page.handle })
    const replies: Array<{ id: number, value: { __orivonHandle: number } }> = []
    channel.port2.onmessage = (event: MessageEvent<(typeof replies)[number]>) => { replies.push(event.data) }
    channel.port2.postMessage({ path: ['pay'], args: [], id: 1 })
    await vi.waitFor(() => { expect(replies).toHaveLength(1) })
    const buffer = createChannelBuffer()
    const header = new Int32Array(buffer, 0, 4)
    channel.port2.postMessage({ syncBuffer: buffer })
    channel.port2.postMessage({ handle: replies[0]?.value.__orivonHandle, awaited: 'done', id: 2, sync: true })
    await vi.waitFor(() => { expect(Atomics.load(header, 0)).toBe(1) })
    expect(decodeReply(new Uint8Array(buffer, 16, header[1]).slice())).toMatchObject({ ok: false, error: { name: 'OrivonShimError', reason: 'not-applicable' } })
  })

  it('on dispose only closes the handle, so the payment goes on, and a settlement after that reaches nobody', async () => {
    const page = payment()
    const client = connectPay(async () => page.handle)
    const handle = await client.pay(REQUEST)
    void (handle.done as Promise<unknown>).catch(() => {})
    await server?.dispose()
    server = undefined
    expect(page.closeCalls()).toBe(1)
    expect(page.statusCalls()).toBe(0)
    page.end(RECEIPT)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(page.closeCalls()).toBe(1)
  })

  it('relays through a Worker that serves its own orivon to a child: done crosses both hops', async () => {
    const page = payment()
    const inner = connect({ pay: async () => page.handle })
    const nested = new MessageChannel()
    const nestedServer = serveOrivon(nested.port1, inner)
    try {
      const grandchild = createOrivonClient(nested.port2) as unknown as { pay: Pay }
      const handle = await grandchild.pay(REQUEST)
      expect(handle.id).toBe('pay_0123456789abcdef0123456789abcdef')
      page.end(RECEIPT)
      await expect(handle.done).resolves.toEqual({ accepted: 0, txid: '0xabc' })
    } finally {
      await nestedServer.dispose()
      nested.port2.close()
    }
  })

  it('has no synchronous twin: a Worker cannot block on the person', () => {
    const twin = (connect({}) as unknown as Record<symbol, Record<string, unknown> | undefined>)[Symbol.for('orivon.synchronous')]
    expect(twin?.pay).toBeUndefined()
  })
})

/**
 * One synchronous call answered by the server, read without blocking: this
 * thread serves it too. The header is sync-channel.ts's: a state word
 * (1 once written), the chunk's length, and the data after 16 bytes.
 */
async function syncReply (orivon: object, path: string[]): Promise<unknown> {
  channel = new MessageChannel()
  server = serveOrivon(channel.port1, orivon)
  const buffer = createChannelBuffer()
  const header = new Int32Array(buffer, 0, 4)
  channel.port2.postMessage({ syncBuffer: buffer })
  channel.port2.postMessage({ path, args: [], id: 1, sync: true })
  await vi.waitFor(() => { expect(Atomics.load(header, 0)).toBe(1) })
  return decodeReply(new Uint8Array(buffer, 16, header[1]).slice())
}

describe('synchronous calls', () => {
  it('refuse a value holding a stream, and cancel it rather than leave it open on the page', async () => {
    const cancel = vi.fn(async () => {})
    const stream = new ReadableStream({ cancel })
    expect(await syncReply({ net: { stream: async () => stream } }, ['net', 'stream'])).toMatchObject({ ok: false, error: { name: 'OrivonShimError' } })
    expect(cancel).toHaveBeenCalled()
  })

  it('refuse a handle whose streams are pumped, and close it', async () => {
    const server = fakeHandle('listener', { connections: new ReadableStream() })
    expect(await syncReply({ net: { listen: async () => server } }, ['net', 'listen'])).toMatchObject({ ok: false })
    expect(server.closedCount()).toBe(1)
  })

  it('refuse a code handle: its functions are asynchronous and it holds nothing to close', async () => {
    const handle = codeHandle('WEB3_SCORE_0_1', { websiteScore: async () => ({ level: 1 }) })
    expect(await syncReply({ use: async () => [handle] }, ['use'])).toMatchObject({ ok: false, error: { name: 'OrivonShimError', reason: 'not-applicable' } })
  })

  it('answer a value that cannot be encoded with an error, never silence the Worker is waiting on', async () => {
    expect(await syncReply({ app: { big: async () => 1n } }, ['app', 'big'])).toMatchObject({ ok: false, error: { name: 'TypeError' } })
  })

  it('ignore a reply channel the page cannot write into', () => {
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, {})
    expect(() => { (channel?.port1.onmessage as (event: { data: unknown }) => void)({ data: { syncBuffer: new SharedArrayBuffer(16) } }) }).not.toThrow()
    expect(() => { (channel?.port1.onmessage as (event: { data: unknown }) => void)({ data: { syncBuffer: new ArrayBuffer(64) } }) }).not.toThrow()
  })
})

/** spawnSync's own request kind (CallBody's spawnSync variant): answered by the runSpawnSync serveOrivon is given, never by an orivon.* path. */
async function syncSpawnReply (runSpawnSync: RunSpawnSync, payload: unknown): Promise<unknown> {
  channel = new MessageChannel()
  server = serveOrivon(channel.port1, {}, runSpawnSync)
  const buffer = createChannelBuffer()
  const header = new Int32Array(buffer, 0, 4)
  channel.port2.postMessage({ syncBuffer: buffer })
  channel.port2.postMessage({ spawnSync: payload, id: 1, sync: true })
  await vi.waitFor(() => { expect(Atomics.load(header, 0)).toBe(1) })
  return decodeReply(new Uint8Array(buffer, 16, header[1]).slice())
}

describe('child_process\'s spawnSync request kind', () => {
  it('is answered by the runSpawnSync serveOrivon was given, with its payload untouched', async () => {
    const seen: unknown[] = []
    const runSpawnSync = async (payload: unknown): Promise<unknown> => { seen.push(payload); return { pid: 1, status: 0, signal: null } }
    expect(await syncSpawnReply(runSpawnSync, { command: '/bin/echo' })).toMatchObject({ ok: true, value: { pid: 1, status: 0, signal: null } })
    expect(seen).toEqual([{ command: '/bin/echo' }])
  })

  it('is a named error, never silence, when no runSpawnSync was given to serve it', async () => {
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, {})
    const buffer = createChannelBuffer()
    const header = new Int32Array(buffer, 0, 4)
    channel.port2.postMessage({ syncBuffer: buffer })
    channel.port2.postMessage({ spawnSync: {}, id: 1, sync: true })
    await vi.waitFor(() => { expect(Atomics.load(header, 0)).toBe(1) })
    expect(decodeReply(new Uint8Array(buffer, 16, header[1]).slice())).toMatchObject({ ok: false, error: { message: expect.stringContaining('child_process.spawnSync') } })
  })

  // The client's own SPAWN_SYNC-exposed function genuinely blocks (callSync,
  // orivon-client.ts) -- calling it here, on the same thread that would have
  // to answer it, would deadlock (this file's own syncReply/syncSpawnReply
  // helpers exist to avoid exactly that). worker/tests/sync-channel.test.ts
  // proves the client's blocking route end to end, in a real thread;
  // child-process/tests/child-process.test.ts's runSpawnSync suite proves
  // what the server side does with a spawnSync payload against real WASI
  // programs.

  // Finding 20: a Worker killed (or its page tab closed) while blocked in
  // spawnSync used to leave its own grandchild running forever on this
  // side -- nothing here ever asked it to stop. `registerChild` is how
  // runSpawnSync now hands this server a way to.
  it('dispose() kills a spawnSync grandchild still running when the Worker that asked for it goes away', async () => {
    let killed = false
    let started: (() => void) | undefined
    const stillRunning = new Promise<void>((resolve) => { started = resolve })
    const runSpawnSync: RunSpawnSync = async (_payload, registerChild) => {
      registerChild((/* kill */) => { killed = true })
      started?.()
      return await new Promise(() => {}) // never resolves on its own -- only dispose() ends this test's own wait
    }
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, {}, runSpawnSync)
    channel.port2.postMessage({ spawnSync: { command: '/bin/x' }, id: 1 })
    await stillRunning
    expect(killed).toBe(false)
    await server.dispose()
    expect(killed).toBe(true)
  })

  it('does not try to kill a spawnSync grandchild that already finished', async () => {
    let killCalls = 0
    const runSpawnSync: RunSpawnSync = async (_payload, registerChild) => {
      registerChild(() => { killCalls++ })
      return { pid: 1, status: 0, signal: null }
    }
    expect(await syncSpawnReply(runSpawnSync, { command: '/bin/x' })).toMatchObject({ ok: true })
    await server?.dispose()
    expect(killCalls).toBe(0)
  })
})

describe('a net.connect the Worker abandons (ADR-0071)', () => {
  it('reaches the page as a signal that aborts when the Worker aborts, and the signal never crosses the port', async () => {
    const seen: Array<{ opts: Record<string, unknown>, signal: AbortSignal | undefined }> = []
    const client = connect({
      net: {
        connect: async (opts: { signal?: AbortSignal }) => await new Promise((_resolve, reject) => {
          seen.push({ opts, signal: opts.signal })
          opts.signal?.addEventListener('abort', () => { reject(Object.assign(new Error('abandoned'), { name: 'OrivonError', code: 'closed' })) }, { once: true })
        })
      }
    })
    const controller = new AbortController()
    const dial = client.net.connect({ host: 'x', port: 443, signal: controller.signal })
    await vi.waitFor(() => { expect(seen).toHaveLength(1) })
    expect(seen[0]?.signal?.aborted).toBe(false)

    controller.abort()

    await expect(dial).rejects.toMatchObject({ code: 'closed' })
    expect(seen[0]?.signal?.aborted).toBe(true)
    expect(seen[0]?.opts).toMatchObject({ host: 'x', port: 443 })
  })

  it('rejects closed for a signal that is already aborted', async () => {
    const client = connect({
      net: { connect: async (opts: { signal?: AbortSignal }) => await new Promise((_resolve, reject) => { opts.signal?.addEventListener('abort', () => { reject(Object.assign(new Error('abandoned'), { name: 'OrivonError', code: 'closed' })) }, { once: true }) }) }
    })

    await expect(client.net.connect({ host: 'x', port: 443, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'closed' })
  })

  it('leaves a call without a signal as it was', async () => {
    const seen: unknown[] = []
    const client = connect({ net: { connect: async (opts: unknown) => { seen.push(opts); return fakeHandle('s9') } } })

    await client.net.connect({ host: 'x', port: 443 })

    expect(seen).toEqual([{ host: 'x', port: 443 }])
  })

  it('injects a signal into net.connect and net.connectSecure alone, whatever a message claims', async () => {
    const seen: unknown[] = []
    channel = new MessageChannel()
    server = serveOrivon(channel.port1, { fs: { readFile: async (opts: unknown) => { seen.push(opts); return new Uint8Array() } } })
    channel.port2.postMessage({ path: ['fs', 'readFile'], args: [{ a: 1 }], id: 1, abandonable: true })

    await vi.waitFor(() => { expect(seen).toHaveLength(1) })
    expect(seen[0]).toEqual({ a: 1 })
  })
})
