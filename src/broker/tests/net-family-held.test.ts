import { afterEach, describe, expect, it } from 'vitest'
import { bindFamilies } from '../adapters/family-bind.js'
import type { FamilyBind } from '../adapters/family-bind.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import type { BindScope, IpFamily } from '../../contracts/index.js'
import { APP, baseDeps, manifestWith, okListenedServer, okUdpSocket } from './index.test-helpers.js'

// The one record of held ports against a network of its own, where the system
// lets `127.0.0.1` and `::1` of one port have two holders: runs on a machine
// with no IPv6 too. Real sockets are ./net-family.test.ts and
// ./net-family-shadow.test.ts.

const OTHER = 'https://other.example.org'
const ONE = 'integration:https://pack.example#one'
const TWO = 'integration:https://pack.example#two'
const DECLARED = { net: { tcp: { listen: { network: ['20000-20009'] } }, udp: { bind: { network: ['20000-20009'] } } } }
const TAKEN = { code: 'limit', platformCode: 'EADDRINUSE' }

const closers: Array<() => Promise<unknown>> = []
afterEach(async () => { for (const close of closers.splice(0)) await close() })

/** `bindFamilies` over a table of `address port`; the wildcard of a version keeps others off its loopback, as Linux does. */
function network (): Pick<CreateBrokerOptions, 'bind' | 'listen'> & { readonly open: Set<string> } {
  const open = new Set<string>()
  const sameVersion = (one: string, other: string): boolean => one.includes(':') === other.includes(':')
  const wild = (address: string): boolean => address === '0.0.0.0' || address === '::'
  const opener: Pick<FamilyBind<string>, 'open' | 'close'> = {
    open: async (address, port) => {
      const clash = [...open].some((held) => {
        const [at = '', on] = held.split(' ')
        return Number(on) === port && sameVersion(at, address) && (at === address || wild(at) || wild(address))
      })
      if (clash) throw Object.assign(new Error('in use'), { code: 'EADDRINUSE' })
      open.add(`${address} ${String(port)}`)
      return `${address} ${String(port)}`
    },
    close: async (socket) => { open.delete(socket) }
  }
  const table = async (ranges: FamilyBind<string>['ranges'], signal: AbortSignal, scope: BindScope, taken?: (port: number) => boolean, family: IpFamily = 'ipv4', ownsIpv4?: (port: number) => BindScope | undefined, chosen?: string) => {
    const { sockets, address, port } = await bindFamilies({ ranges, signal, scope, taken, family, ownsIpv4, address: chosen, anyKeepsLoopback: true, ...opener })
    return { localAddress: address, localPort: port, destroy: async () => { for (const socket of sockets) open.delete(socket) } }
  }
  return {
    open,
    bind: async (ranges, signal, scope, taken, family, ownsIpv4, address) => okUdpSocket(await table(ranges, signal, scope, taken, family, ownsIpv4, address)),
    listen: async (...args) => okListenedServer(await table(...args))
  }
}

async function granted (net: ReturnType<typeof network>): Promise<Broker> {
  const broker = createBroker(baseDeps({ bind: net.bind, listen: net.listen }))
  for (const origin of [APP, OTHER]) broker.registerApp(origin, manifestWith(DECLARED))
  for (const origin of [APP, OTHER, ONE, TWO]) {
    await broker.grant(origin, 'tcp.listen.network', ['20000-20009'])
    await broker.grant(origin, 'udp.bind.network', ['20000-20009'])
  }
  return broker
}

describe.each(['listen', 'udpBind'] as const)('%s: a port one site holds, in the other IP version', (method) => {
  type Held = { readonly localPort: number, readonly localAddress: string, close: () => Promise<void> }
  const openBy = async (broker: Broker, origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily }): Promise<Held> => {
    const held: Held = await broker.net[method](origin, opts)
    closers.push(async () => { await held.close() })
    return held
  }

  it.each([['ipv4', 'ipv6'], ['ipv6', 'ipv4'], ['ipv6', 'both'], ['both', 'ipv6']] as const)('held on %s, it is taken for another site on %s, named or in a range, until it is given back', async (first, then) => {
    const net = network()
    const broker = await granted(net)
    const held = await openBy(broker, OTHER, { port: 20_003, family: first })
    const before = [...net.open]
    await expect(broker.net[method](APP, { port: 20_003, family: then })).rejects.toMatchObject(TAKEN)
    expect([...net.open], 'nothing is left bound').toEqual(before)
    for (let i = 0; i < 9; i += 1) expect((await openBy(broker, APP, { port: 0, family: then })).localPort).not.toBe(20_003)
    await held.close()
    expect((await openBy(broker, APP, { port: 20_003, family: then })).localPort).toBe(20_003)
  })

  it('is the holder\'s own to take in the version it does not hold, at either scope', async () => {
    for (const scope of ['local', 'network'] as const) {
      const broker = await granted(network())
      await openBy(broker, APP, { port: 20_004, scope })
      expect(await openBy(broker, APP, { port: 20_004, scope, family: 'ipv6' })).toMatchObject({ localPort: 20_004, localAddress: scope === 'local' ? '::1' : '::' })
    }
  })

  it('is taken on IPv6 when another program holds it on 127.0.0.1', async () => {
    const net = network()
    net.open.add('127.0.0.1 20005')
    const broker = await granted(net)
    await expect(broker.net[method](APP, { port: 20_005, family: 'ipv6' })).rejects.toMatchObject(TAKEN)
    expect([...net.open]).toEqual(['127.0.0.1 20005'])
  })

  it('is taken for an integration of the same package too, since its reader asks `::1` first', async () => {
    const broker = await granted(network())
    await openBy(broker, ONE, { port: 20_006 })
    await expect(broker.net[method](TWO, { port: 20_006, family: 'ipv6' })).rejects.toMatchObject(TAKEN)
  })
})

describe('what a page may load from its own listener', () => {
  it('is what holds the IPv4 port, and stays while that one does', async () => {
    const broker = await granted(network())
    const six = await broker.net.listen(APP, { port: 20_001, family: 'ipv6' })
    expect(broker.embed.holdsListenerSync(APP, 20_001)).toBe(false)
    const four = await broker.net.listen(APP, { port: 20_001 }).catch((error: unknown) => error)
    expect(four).not.toBeInstanceOf(Error)
    expect(broker.embed.holdsListenerSync(APP, 20_001)).toBe(true)
    await six.close()
    expect(broker.embed.holdsListenerSync(APP, 20_001)).toBe(true)
  })
})
