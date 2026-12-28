import { describe, expect, it, vi } from 'vitest'
import { installHostNet } from '../integration-host-net-world.js'
import type { HostNetBridge } from '../integration-host-net.js'
import type { TunnelRun } from '../integration-host-tunnel.js'
import { installHostApi } from '../integration-host-world.js'
import { surfaceBuilders } from '../surface/tests/main-world-socket.test-helpers.js'
import type { HostBridge } from '../integration-host-surface.js'

const STREAMS = Symbol.for('orivon.surface-builders')
const TUNNEL = Symbol.for('orivon.integration-tunnel')
const LIMITS = { readWindowBytes: 1, writeWindowBytes: 1, inboundDatagramWindow: 1, outboundDatagramWindow: 1 }
const TARGET = { host: 'example.test', port: 443, isolation: 'f'.repeat(32) }

/** The installers as the main world gets them: their source text, evaluated afresh with nothing of this module around them. */
const installNet = new Function(`return (${installHostNet.toString()})`)() as typeof installHostNet
const installApi = new Function(`return (${installHostApi.toString()})`)() as typeof installHostApi

/** The socket the stream builders make of a stream's port: what the browser sends is read from `readable`, what the page gives is written to `writable`. */
function fakeTcp (): {
  readonly tcp: { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array>, closed: Promise<void>, close: () => Promise<void> }
  readonly fromBrowser: WritableStreamDefaultWriter<Uint8Array>
  readonly toBrowser: ReadableStreamDefaultReader<Uint8Array>
  readonly closeCount: () => number
  readonly closePort: () => void
} {
  const inbound = new TransformStream<Uint8Array, Uint8Array>()
  const outbound = new TransformStream<Uint8Array, Uint8Array>()
  let closePort = (): void => {}
  const closed = new Promise<void>((resolve) => { closePort = resolve })
  let closes = 0
  const fromBrowser = inbound.writable.getWriter()
  return {
    tcp: {
      readable: inbound.readable,
      writable: outbound.writable,
      closed,
      // As the real socket's close does: the read side ends, so a pipe from it settles.
      close: async () => {
        closes += 1
        closePort()
        await fromBrowser.close().catch(() => {})
      }
    },
    fromBrowser,
    toBrowser: outbound.readable.getReader(),
    closeCount: () => closes,
    closePort: () => { closePort() }
  }
}

function bridgeWith (registered: TunnelRun[], refusal?: unknown): HostNetBridge {
  return {
    netConnect: async () => await Promise.resolve({} as never),
    netConnectSecure: async () => await Promise.resolve({} as never),
    netListen: async () => await Promise.resolve({} as never),
    netListenSecure: async () => await Promise.resolve({} as never),
    netUdpBind: async () => await Promise.resolve({} as never),
    netLookup: async () => await Promise.resolve([]),
    routerOpen: async () => await Promise.resolve({ state: 'off' } as const),
    routerClose: async () => {},
    tunnel: { provide: (run) => { if (refusal !== undefined) throw refusal; registered.push(run) } }
  }
}

function stand (bridge: HostNetBridge, tcp: unknown = fakeTcp().tcp): { target: Record<symbol, unknown>, provideTunnel: ((open: unknown, datagrams?: unknown) => void) | undefined } {
  const target: Record<symbol, unknown> = { [STREAMS]: { ...surfaceBuilders(), buildSocket: () => tcp } }
  installNet(bridge, target)
  return { target, provideTunnel: target[TUNNEL] as ((open: unknown, datagrams?: unknown) => void) | undefined }
}

const thrown = (run: () => unknown): unknown => { try { run() } catch (error) { return error } return undefined }
const settle = async (): Promise<void> => { for (let turn = 0; turn < 20; turn++) await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

describe('provideTunnel standing in a tunnel host\'s main world', () => {
  it('is left only when the bridge has a tunnel, and not enumerable', () => {
    const none = stand({ netConnect: async () => await Promise.resolve({} as never), netConnectSecure: async () => await Promise.resolve({} as never), netListen: async () => await Promise.resolve({} as never), netListenSecure: async () => await Promise.resolve({} as never), netUdpBind: async () => await Promise.resolve({} as never), netLookup: async () => await Promise.resolve([]), routerOpen: async () => await Promise.resolve({ state: 'off' } as const), routerClose: async () => {} })
    expect(none.provideTunnel).toBeUndefined()
    const some = stand(bridgeWith([]))
    expect(typeof some.provideTunnel).toBe('function')
    expect(Object.keys(some.target)).toEqual([])
  })

  it('is taken by the surface as orivonIntegration.provideTunnel and removed, so no script of the page finds the slot', () => {
    const { target, provideTunnel } = stand(bridgeWith([]))
    const hostBridge: HostBridge = { provide: () => {}, onForget: () => {}, use: async () => await Promise.resolve([]), callCode: async () => await Promise.resolve(null), callStream: () => ({ next: async () => await Promise.resolve({ done: true, value: undefined }), cancel: () => {} }), progress: () => {}, condition: () => {}, report: () => {} }
    const surface: { orivonIntegration?: Record<symbol | string, unknown> } = {}
    Reflect.defineProperty(surface, TUNNEL, { value: target[TUNNEL], configurable: true })
    installApi(hostBridge, surface)
    expect(surface.orivonIntegration?.['provideTunnel']).toBe(provideTunnel)
    expect(Object.getOwnPropertyDescriptor(surface, TUNNEL)).toBeUndefined()
    expect(Object.keys(surface.orivonIntegration ?? {}).sort()).toEqual(['condition', 'limit', 'onForget', 'provide', 'provideTunnel', 'refusal', 'report', 'unavailable', 'unsent', 'use', 'version'])
  })

  it('refuses what is not a function, as a real Error carrying the code', () => {
    const registered: TunnelRun[] = []
    const { provideTunnel } = stand(bridgeWith(registered))
    for (const bad of [undefined, 'open', {}, 5]) {
      const error = thrown(() => { provideTunnel?.(bad) })
      expect(error instanceof Error, String(bad)).toBe(true)
      expect(error).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    }
    expect(registered).toEqual([])
  })

  it('takes a second opener, of datagram channels, only where the entry\'s kinds hold udp', () => {
    const open = async (): Promise<unknown> => await Promise.resolve({})
    const datagrams = async (): Promise<unknown> => await Promise.resolve({})
    const registered: TunnelRun[] = []
    const tcpOnly = stand(bridgeWith(registered))
    expect(thrown(() => { tcpOnly.provideTunnel?.(open, datagrams) })).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    const udp = bridgeWith(registered)
    const both = stand({ ...udp, tunnel: { ...udp.tunnel!, datagrams: true } })
    expect(thrown(() => { both.provideTunnel?.(open, 'no function') })).toMatchObject({ name: 'OrivonError', code: 'invalid' })
    expect(registered).toEqual([])
    both.provideTunnel?.(open, datagrams)
    expect(registered).toHaveLength(1)
  })

  it('registers one opener, and throws the code the isolated side refused a second one by', () => {
    const registered: TunnelRun[] = []
    const first = stand(bridgeWith(registered))
    first.provideTunnel?.(async () => await Promise.resolve({}))
    expect(registered).toHaveLength(1)
    const second = stand(bridgeWith([], { code: 'invalid', message: 'the tunnel opener was registered already' }))
    expect(thrown(() => { second.provideTunnel?.(async () => await Promise.resolve({})) })).toMatchObject({ name: 'OrivonError', code: 'invalid', message: 'the tunnel opener was registered already' })
  })
})

describe('a stream the page opens', () => {
  async function run (open: (target: unknown) => Promise<unknown>): Promise<{ made: ReturnType<typeof fakeTcp>, opened: ReturnType<typeof vi.fn>, done: Promise<void> }> {
    const registered: TunnelRun[] = []
    const made = fakeTcp()
    stand(bridgeWith(registered), made.tcp).provideTunnel?.(open)
    const opened = vi.fn<(ok: boolean, code?: unknown, words?: unknown) => void>()
    return { made, opened, done: registered[0]!({} as never, TARGET, opened) }
  }

  it('gives the page\'s opener the target and its isolation token and nothing else, frozen', async () => {
    const seen: unknown[] = []
    const { done } = await run(async (target) => { seen.push(target, Object.isFrozen(target), Object.keys(target as object).sort()); return await Promise.reject(new Error('stop here')) })
    await done
    expect(seen).toEqual([TARGET, true, ['host', 'isolation', 'port']])
  })

  it('carries bytes both ways between the browser\'s socket and the page\'s stream, and says it opened', async () => {
    const page = { in: new TransformStream<Uint8Array, Uint8Array>(), out: new TransformStream<Uint8Array, Uint8Array>() }
    const { made, opened } = await run(async () => await Promise.resolve({ readable: page.out.readable, writable: page.in.writable }))
    await settle()
    expect(opened).toHaveBeenCalledExactlyOnceWith(true)
    const received = page.in.readable.getReader()
    await made.fromBrowser.write(Uint8Array.from([1, 2, 3]))
    expect((await received.read()).value).toEqual(Uint8Array.from([1, 2, 3]))
    const sending = page.out.writable.getWriter()
    await sending.write(Uint8Array.from([4, 5]))
    expect((await made.toBrowser.read()).value).toEqual(Uint8Array.from([4, 5]))
  })

  it('ends the page\'s writable when the browser ends its side, and the browser\'s when the page ends its own, then closes the socket once', async () => {
    const page = { in: new TransformStream<Uint8Array, Uint8Array>(), out: new TransformStream<Uint8Array, Uint8Array>() }
    const { made, done } = await run(async () => await Promise.resolve({ readable: page.out.readable, writable: page.in.writable }))
    await settle()
    const received = page.in.readable.getReader()
    await made.fromBrowser.close()
    expect((await received.read()).done).toBe(true)
    expect(made.closeCount()).toBe(0)
    await page.out.writable.getWriter().close()
    expect((await made.toBrowser.read()).done).toBe(true)
    await done
    expect(made.closeCount()).toBe(1)
  })

  it('closes the socket and ends both ways when the page\'s stream fails', async () => {
    const page = { in: new TransformStream<Uint8Array, Uint8Array>(), out: new TransformStream<Uint8Array, Uint8Array>() }
    const { made, done } = await run(async () => await Promise.resolve({ readable: page.out.readable, writable: page.in.writable }))
    await settle()
    await page.out.writable.abort(new Error('the circuit broke'))
    await done
    expect(made.closeCount()).toBe(1)
    await expect(made.fromBrowser.write(Uint8Array.from([1]))).rejects.toBeDefined()
  })

  it.each([
    ['rejects', async () => await Promise.reject(new Error('could not open')), undefined, 'could not open'],
    ['returns nothing', async () => await Promise.resolve(undefined), undefined, 'the opener returned no stream'],
    ['returns streams of another kind', async () => await Promise.resolve({ readable: {}, writable: {} }), undefined, 'the opener returned no stream'],
    ['returns only half a stream', async () => await Promise.resolve({ readable: new ReadableStream() }), undefined, 'the opener returned no stream']
  ])('says it did not open, with what it can say why, and closes the socket when the opener %s', async (_name, open, code, words) => {
    const { made, opened, done } = await run(open)
    await done
    expect(opened).toHaveBeenCalledExactlyOnceWith(false, code, words)
    expect(made.closeCount()).toBe(1)
  })

  it('passes on the code and the message a refusal carries, and cuts a message that is far too long', async () => {
    const refused = Object.assign(new Error('this tunnel holds no network'), { code: 'unavailable' })
    const first = await run(async () => await Promise.reject(refused))
    await first.done
    expect(first.opened).toHaveBeenCalledExactlyOnceWith(false, 'unavailable', 'this tunnel holds no network')
    const long = await run(async () => await Promise.reject(Object.assign(new Error('x'.repeat(100_000)), { code: 'c'.repeat(500) })))
    await long.done
    expect(long.opened.mock.calls[0]?.[1]).toBe('c'.repeat(64))
    expect((long.opened.mock.calls[0]?.[2] as string).length).toBe(4096)
  })

  it('takes nothing from a refusal that is no text, or whose properties throw, and still says it did not open', async () => {
    const hostile = { get code (): string { throw new Error('a getter that runs page code') }, get message (): string { throw new Error('another') } }
    const thrownByGetter = await run(async () => await Promise.reject(hostile))
    await thrownByGetter.done
    expect(thrownByGetter.opened).toHaveBeenCalledExactlyOnceWith(false, undefined, undefined)
    const odd = await run(async () => await Promise.reject({ code: 7, message: { not: 'text' } }))
    await odd.done
    expect(odd.opened).toHaveBeenCalledExactlyOnceWith(false, undefined, undefined)
    const bare = await run(async () => await Promise.reject('just a string'))
    await bare.done
    expect(bare.opened).toHaveBeenCalledExactlyOnceWith(false, undefined, undefined)
  })

  it('cancels a stream that arrives after the browser gave the connection up, and says it did not open', async () => {
    const readable = new ReadableStream<Uint8Array>()
    const cancel = vi.spyOn(readable, 'cancel')
    const writable = new WritableStream<Uint8Array>()
    const abort = vi.spyOn(writable, 'abort')
    let deliver: (stream: unknown) => void = () => {}
    const { made, opened, done } = await run(async () => await new Promise((resolve) => { deliver = resolve }))
    made.closePort()
    await settle()
    deliver({ readable, writable })
    await done
    expect(opened).toHaveBeenCalledExactlyOnceWith(false, undefined, undefined)
    expect(cancel).toHaveBeenCalledOnce()
    expect(abort).toHaveBeenCalledOnce()
  })
})
