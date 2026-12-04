import { describe, expect, it, vi } from 'vitest'
import { installHostNet } from '../integration-host-net-world.js'
import type { HostNetBridge } from '../integration-host-net.js'

const STREAMS = Symbol.for('orivon.stream-builders')
const INTEGRATION_NET = Symbol.for('orivon.integration-net')
const INTERNAL_NET = Symbol.for('orivon.internal-net')
const LIMITS = { readWindowBytes: 1, writeWindowBytes: 1, inboundDatagramWindow: 1, outboundDatagramWindow: 1 }

interface Net {
  connect: (opts?: unknown) => Promise<unknown>
  connectSecure: (opts?: unknown) => Promise<unknown>
  lookup: (opts?: unknown) => Promise<unknown>
  udpBind: (opts?: unknown) => Promise<unknown>
  listen: (opts?: unknown) => Promise<unknown>
  listenSecure: (opts?: unknown) => Promise<unknown>
}

/** The installer as the main world gets it: its source text, evaluated afresh with nothing of this module around it. */
const serialised = new Function(`return (${installHostNet.toString()})`)() as typeof installHostNet

type Writable<T> = { -readonly [K in keyof T]: T[K] }

function fakeBridge (): Writable<HostNetBridge> & { connects: unknown[][], secures: unknown[][], binds: Array<[string, unknown]> } {
  const connects: unknown[][] = []
  const secures: unknown[][] = []
  const binds: Array<[string, unknown]> = []
  return {
    connects,
    secures,
    binds,
    netListen: async (opts) => { binds.push(['listen', opts]); return await Promise.resolve({ id: 'handle-3' } as never) },
    netListenSecure: async (opts) => { binds.push(['listenSecure', opts]); return await Promise.resolve({ id: 'handle-4' } as never) },
    netUdpBind: async (opts) => { binds.push(['udpBind', opts]); return await Promise.resolve({ id: 'handle-5' } as never) },
    netConnect: async (...args: unknown[]) => { connects.push(args); return await Promise.resolve({ id: 'handle-1' } as never) },
    netConnectSecure: async (...args: unknown[]) => { secures.push(args); return await Promise.resolve({ id: 'handle-2' } as never) },
    netLookup: async () => await Promise.resolve([{ address: '93.184.216.34', family: 'IPv4' }])
  }
}

function stand (bridge: HostNetBridge = fakeBridge(), servers: readonly string[] = []): { target: Record<symbol, unknown>, net: Net, internal: Net & { callerIsPage: () => boolean }, built: unknown[] } {
  const built: unknown[] = []
  const target: Record<symbol, unknown> = {
    [STREAMS]: vi.fn(() => ({
      buildSocket: (descriptor: unknown) => { built.push(descriptor); return { socket: descriptor } },
      buildServer: (descriptor: unknown) => { built.push(descriptor); return { server: descriptor } },
      buildUdpSocket: (descriptor: unknown) => { built.push(descriptor); return { udp: descriptor } }
    }))
  }
  serialised(bridge, LIMITS, servers, target)
  return { target, net: target[INTEGRATION_NET] as Net, internal: target[INTERNAL_NET] as Net & { callerIsPage: () => boolean }, built }
}

describe('the network standing in an egress host\'s main world', () => {
  it('needs nothing outside its own body: the source evaluated alone works the same as the module', async () => {
    const bridge = fakeBridge()

    const { net, built } = stand(bridge)
    await net.connect({ host: 'esplora.example', port: 443 })

    expect(bridge.connects).toHaveLength(1)
    expect(built).toEqual([{ id: 'handle-1' }])
  })

  it('leaves two frozen slots that cannot be enumerated, and takes the stream builders away', () => {
    const { target, net, internal } = stand()

    expect(Object.isFrozen(net)).toBe(true)
    expect(Object.keys(net).sort()).toEqual(['connect', 'connectSecure', 'listen', 'listenSecure', 'lookup', 'udpBind'])
    expect(Object.isFrozen(internal)).toBe(true)
    expect(Object.getOwnPropertySymbols(target)).toEqual(expect.arrayContaining([INTEGRATION_NET, INTERNAL_NET]))
    expect(Object.getOwnPropertySymbols(target)).not.toContain(STREAMS)
    expect(Object.keys(target)).toEqual([])
  })

  it('names the servers it holds on a frozen list, and the list is a copy the caller\'s array cannot change', () => {
    const held = ['rpc.example:9545', 'index.example:443']
    const { net } = stand(fakeBridge(), held)

    expect(Object.keys(net).sort()).toEqual(['connect', 'connectSecure', 'listen', 'listenSecure', 'lookup', 'servers', 'udpBind'])
    expect((net as unknown as { servers: readonly string[] }).servers).toEqual(['rpc.example:9545', 'index.example:443'])
    expect(Object.isFrozen((net as unknown as { servers: readonly string[] }).servers)).toBe(true)
    held.push('later.example:443')
    expect((net as unknown as { servers: readonly string[] }).servers).toHaveLength(2)
  })

  it('has no servers member when the declaration lists none, so a page reads "any public server" from its absence', () => {
    expect('servers' in stand().net).toBe(false)
  })

  it('stands nothing, and says so, when the stream builders were not left', () => {
    expect(() => { serialised(fakeBridge(), LIMITS, [], {}) }).toThrow(/stream builders/)
  })

  it('builds a listener and a datagram socket as a page\'s are, and hands the bridge the options as given', async () => {
    const bridge = fakeBridge()
    const { net, built } = stand(bridge)

    expect(await net.listen({ port: 8333, scope: 'local' })).toEqual({ server: { id: 'handle-3' } })
    expect(await net.listenSecure({ port: 8443, cert: 'C', key: 'K' })).toEqual({ server: { id: 'handle-4' } })
    expect(await net.udpBind({ port: 6881 })).toEqual({ udp: { id: 'handle-5' } })
    expect(bridge.binds).toEqual([['listen', { port: 8333, scope: 'local' }], ['listenSecure', { port: 8443, cert: 'C', key: 'K' }], ['udpBind', { port: 6881 }]])
    expect(built).toHaveLength(3)
  })

  it('revives the refusal of a listen and of a datagram bind as an Error with its code, and the internal path carries neither', async () => {
    const bridge = fakeBridge()
    bridge.netListen = async () => await Promise.reject({ name: 'OrivonError', message: 'no tcp.listen.local or network grant is held by this origin', code: 'denied' })
    bridge.netUdpBind = async () => await Promise.reject({ name: 'OrivonError', message: 'no udp.bind.local or network grant is held by this origin', code: 'denied' })
    const { net, internal } = stand(bridge)

    await expect(net.listen({ port: 8333 })).rejects.toMatchObject({ name: 'OrivonError', code: 'denied', message: 'no tcp.listen.local or network grant is held by this origin' })
    await expect(net.udpBind({ port: 6881 })).rejects.toMatchObject({ code: 'denied' })
    expect(Object.keys(internal).sort()).toEqual(['callerIsPage', 'connect', 'connectSecure'])
  })

  it('is called by the routed fetch as the integration itself: there is no other script to tell apart', () => {
    expect(stand().internal.callerIsPage()).toBe(true)
  })

  it('hands the bridge what it was asked for without the signal, which cannot cross', async () => {
    const bridge = fakeBridge()
    const { net } = stand(bridge)

    await net.connectSecure({ host: 'esplora.example', port: 443, servername: 'esplora.example', signal: new AbortController().signal })

    expect(bridge.secures[0]?.[0]).toEqual({ host: 'esplora.example', port: 443, servername: 'esplora.example' })
  })

  it('refuses an aborted signal before anything is dialled', async () => {
    const bridge = fakeBridge()
    const { net } = stand(bridge)
    const controller = new AbortController()
    controller.abort()

    await expect(net.connect({ host: 'esplora.example', port: 443, signal: controller.signal })).rejects.toMatchObject({ name: 'OrivonError', code: 'closed' })
    expect(bridge.connects).toEqual([])
  })

  it('refuses a signal that is not one', async () => {
    const { net } = stand()

    await expect(net.connect({ host: 'esplora.example', port: 443, signal: {} })).rejects.toMatchObject({ code: 'invalid' })
  })

  it('has the bridge withdraw the dial when the signal aborts while it is in flight', async () => {
    const withdrawn = vi.fn()
    const bridge = fakeBridge()
    bridge.netConnect = async (_opts, onAbandon) => {
      onAbandon?.(withdrawn)
      return await new Promise(() => {})
    }
    const { net } = stand(bridge)
    const controller = new AbortController()

    void net.connect({ host: 'esplora.example', port: 443, signal: controller.signal })
    await Promise.resolve()
    controller.abort()

    expect(withdrawn).toHaveBeenCalledOnce()
  })

  it('revives a refusal of the broker as an Error with its code', async () => {
    const bridge = fakeBridge()
    bridge.netConnect = async () => { throw { name: 'OrivonError', message: 'the local network is not reachable', code: 'denied' } }
    const { net } = stand(bridge)

    const error = await net.connect({ host: '192.168.1.1', port: 80 }).catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ name: 'OrivonError', code: 'denied', message: 'the local network is not reachable' })
  })

  it('resolves a lookup through the bridge', async () => {
    expect(await stand().net.lookup({ hostname: 'esplora.example' })).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])
  })
})
