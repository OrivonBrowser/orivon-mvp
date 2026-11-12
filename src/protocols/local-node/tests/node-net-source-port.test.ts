import { describe, expect, it } from 'vitest'
import type { LookupAddress } from '../../../contracts/index.js'
import type { Dial, DialedSocket, Listen } from '../../../broker/broker-contracts.js'
import { MAX_SOCKETS, createNodeNet } from '../node-net.js'
import type { NodeNetHooks } from '../node-net.js'

const API_PORT = 24_242
/** The port the host chose to dial from, and the one it asked the router to forward. */
const PUNCH = 52_000
const PEERS = 51_234

function fakeSocket (): DialedSocket {
  return {
    readable: new ReadableStream<Uint8Array>({ start () {} }),
    writable: new WritableStream<Uint8Array>(),
    remoteAddress: '1.1.1.1',
    remotePort: 1,
    localAddress: '10.0.0.2',
    localPort: PUNCH,
    setNoDelay: async () => {},
    setKeepAlive: async () => {},
    destroy: async () => {}
  }
}

interface Dialled { readonly addresses: readonly string[], readonly port: number, readonly localPort: number | undefined, readonly arguments: number }

function world (hooks: NodeNetHooks = { punchPort: PUNCH }, answers: Record<string, readonly string[]> = {}): { net: ReturnType<typeof createNodeNet>, dials: Dialled[], listens: string[] } {
  const dials: Dialled[] = []
  const listens: string[] = []
  const dial = async (...given: Parameters<Dial>): ReturnType<Dial> => {
    dials.push({ addresses: given[0], port: given[1], localPort: given[3], arguments: given.length })
    return fakeSocket()
  }
  const listen: Listen = async (_ranges, _signal, scope) => {
    listens.push(scope)
    return { localAddress: '127.0.0.1', localPort: API_PORT, accept: async () => await new Promise(() => {}), destroy: async () => {} }
  }
  const lookup = async (hostname: string): Promise<readonly LookupAddress[]> => {
    const found = answers[hostname]
    if (found === undefined) throw Object.assign(new Error('no such name'), { code: 'unreachable' })
    return found.map((address) => ({ address, family: address.includes(':') ? 'IPv6' as const : 'IPv4' as const }))
  }
  const net = createNodeNet(API_PORT, { dial, listen, bind: async () => { throw new Error('unused') }, lookup }, hooks)
  return { net, dials, listens }
}

describe('the one source port a publishing node dials from', () => {
  it('dials a public IPv4 address from exactly that port', async () => {
    const { net, dials } = world()
    await net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH })
    expect(dials).toEqual([{ addresses: ['8.8.8.8'], port: 4001, localPort: PUNCH, arguments: 4 }])
  })

  it('dials a name whose answers are all public IPv4 addresses from that port, with the checked literals', async () => {
    const { net, dials } = world({ punchPort: PUNCH }, { 'peer.test': ['8.8.8.8', '1.1.1.1'] })
    await net.connect({ host: 'peer.test', port: 4001, localPort: PUNCH })
    expect(dials).toEqual([{ addresses: ['8.8.8.8', '1.1.1.1'], port: 4001, localPort: PUNCH, arguments: 4 }])
  })

  it('hands a connect that names no source port to the dial as it always was, with no fourth argument', async () => {
    const { net, dials } = world()
    await net.connect({ host: '8.8.8.8', port: 4001 })
    expect(dials).toEqual([{ addresses: ['8.8.8.8'], port: 4001, localPort: undefined, arguments: 3 }])
  })

  it.each([PUNCH - 1, PUNCH + 1, 0, 80, 1024, 65_535, PEERS, API_PORT])('refuses source port %i, which is not the one the host chose', async (localPort) => {
    const { net, dials } = world()
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort })).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it.each([undefined, 0])('refuses every source port when the host chose none (%s), so a node that is not publishing dials from the system\'s ports only', async (punchPort) => {
    const { net, dials } = world({ punchPort })
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort: 0 })).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it.each(['10.0.0.1', '192.168.1.5', '127.0.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1'])('refuses a destination that is not public: %s', async (host) => {
    const { net, dials } = world()
    await expect(net.connect({ host, port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it('refuses a name with one answer that is not public, whole, as a dial from any port does', async () => {
    const { net, dials } = world({ punchPort: PUNCH }, { 'mixed.test': ['8.8.8.8', '10.0.0.1'] })
    await expect(net.connect({ host: 'mixed.test', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it('refuses an IPv6 destination: the source is the IPv4 wildcard', async () => {
    const { net, dials } = world({ punchPort: PUNCH }, { 'v6.test': ['2606:4700:4700::1111', '2606:4700:4700::1001'] })
    await expect(net.connect({ host: '2606:4700:4700::1111', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    await expect(net.connect({ host: 'v6.test', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it('dials only the IPv4 answers of a name that has both, from that port, and all of them when it has IPv4 ones alone', async () => {
    const { net, dials } = world({ punchPort: PUNCH }, { 'both.test': ['2606:4700:4700::1111', '8.8.8.8', '1.1.1.1'] })
    await net.connect({ host: 'both.test', port: 4001, localPort: PUNCH })
    await net.connect({ host: 'both.test', port: 4001 })
    expect(dials).toEqual([
      { addresses: ['8.8.8.8', '1.1.1.1'], port: 4001, localPort: PUNCH, arguments: 4 },
      { addresses: ['2606:4700:4700::1111', '8.8.8.8', '1.1.1.1'], port: 4001, localPort: undefined, arguments: 3 }
    ])
  })

  it('refuses an IPv4-mapped IPv6 address, which is dialled as the IPv6 address it is written as', async () => {
    const { net, dials } = world()
    await expect(net.connect({ host: '::ffff:8.8.8.8', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it.each(['0.0.0.0', '10.0.0.2', '127.0.0.1', '::'])('refuses a source address (%s) beside the port, the wildcard too: the node never names one', async (localAddress) => {
    const { net, dials } = world()
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH, localAddress } as never)).rejects.toMatchObject({ code: 'denied' })
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localAddress } as never)).rejects.toMatchObject({ code: 'denied' })
    expect(dials).toEqual([])
  })

  it('still refuses a port that is not one, before anything else', async () => {
    const { net, dials } = world()
    await expect(net.connect({ host: '8.8.8.8', port: 0, localPort: PUNCH })).rejects.toMatchObject({ code: 'invalid' })
    expect(dials).toEqual([])
  })

  it('counts a dial from that port among the node\'s sockets, and a refused one holds no place', async () => {
    const { net, dials } = world()
    for (let index = 0; index < 5; index++) await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH + 1 })).rejects.toMatchObject({ code: 'denied' })
    await expect(net.connect({ host: '10.0.0.1', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    await expect(net.connect({ host: '2606:4700:4700::1111', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    const open = []
    for (let index = 0; index < MAX_SOCKETS; index++) open.push(await net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH }))
    expect(open).toHaveLength(MAX_SOCKETS)
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH })).rejects.toMatchObject({ code: 'limit' })
    await expect(net.connect({ host: '8.8.8.8', port: 4001 })).rejects.toMatchObject({ code: 'limit' })
    expect(dials).toHaveLength(MAX_SOCKETS)
    await open[0]?.close()
    await net.connect({ host: '8.8.8.8', port: 4001, localPort: PUNCH })
  })

  it('never listens on it, whatever the scope, and a node listens on its peers port as before', async () => {
    const { net, listens } = world({ punchPort: PUNCH, publishPort: PEERS })
    for (const scope of ['local', 'network'] as const) await expect(net.listen({ port: PUNCH, scope })).rejects.toMatchObject({ code: 'denied' })
    await expect(net.listen({ port: PUNCH })).rejects.toMatchObject({ code: 'denied' })
    expect(listens).toEqual([])
    await net.listen({ port: PEERS, scope: 'network' })
    expect(listens).toEqual(['network'])
  })

  it.each<[string, NodeNetHooks]>([
    ['the peers port', { punchPort: PEERS, publishPort: PEERS }],
    ['the API port', { punchPort: API_PORT }]
  ])('takes a source port equal to %s for none: a dial from a port something listens on would fail, and that port is not for dialling', async (_name, hooks) => {
    const { net, dials, listens } = world(hooks)
    await expect(net.connect({ host: '8.8.8.8', port: 4001, localPort: hooks.punchPort as number })).rejects.toMatchObject({ code: 'denied' })
    expect(net.bindSource?.({ port: hooks.punchPort as number, family: 'ipv4', wildcard: true })).toBe(false)
    expect(dials).toEqual([])
    if (hooks.publishPort !== undefined) {
      await net.listen({ port: hooks.publishPort, scope: 'network' })
      expect(listens).toEqual(['network'])
    }
  })

  describe('the bind that names it', () => {
    it('accepts a bind to that port on the IPv4 wildcard address as a source port', () => {
      const { net } = world()
      expect(net.bindSource?.({ port: PUNCH, family: 'ipv4', wildcard: true })).toBe(true)
    })

    it.each<[string, { port: number, family: 'ipv4' | 'ipv6', wildcard: boolean }]>([
      ['an IPv6 bind to the wildcard address', { port: PUNCH, family: 'ipv6', wildcard: true }],
      ['an IPv6 bind to a single address', { port: PUNCH, family: 'ipv6', wildcard: false }],
      ['an IPv4 bind to a single address', { port: PUNCH, family: 'ipv4', wildcard: false }]
    ])('refuses %s to that port', (_name, local) => {
      const { net } = world()
      expect(() => net.bindSource?.(local)).toThrowError(expect.objectContaining({ code: 'denied' }))
    })

    it.each([PUNCH - 1, PUNCH + 1, 80, PEERS, API_PORT, 65_535])('takes a bind to port %i as it always was: no source port, nothing refused', (port) => {
      const { net } = world({ punchPort: PUNCH, publishPort: PEERS })
      for (const family of ['ipv4', 'ipv6'] as const) for (const wildcard of [true, false]) expect(net.bindSource?.({ port, family, wildcard })).toBe(false)
    })

    it.each([undefined, 0, 80, PEERS])('names no port a source port when the host chose none (%s), whatever the bind: the node is not publishing', (punchPort) => {
      const { net } = world({ punchPort, publishPort: PEERS })
      for (const family of ['ipv4', 'ipv6'] as const) for (const wildcard of [true, false]) expect(net.bindSource?.({ port: PUNCH, family, wildcard })).toBe(false)
    })
  })
})
