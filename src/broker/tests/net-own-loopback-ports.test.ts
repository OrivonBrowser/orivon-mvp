import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { fail } from '../errors.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// A loopback grant reaches the person's own services, never the loopback
// listeners Orivon runs itself (the verifier, held local nodes, route fronts):
// those are kept from pages by the webRequest gate, which an orivon.net socket
// never passes through, so the broker refuses them where it decides. A connection
// to one answers as a connection to a port nothing listens on does, so a loopback
// grant cannot be used to list which of the ports it covers are held.

const OWN_PORT = 23456
const OTHER_PORT = 23457
const RANGE = '20000-32767'
const ownLoopbackPort: NonNullable<CreateBrokerOptions['ownLoopbackPort']> = (port) => port === OWN_PORT

/** What the adapter's dial to a port nothing listens on rejects with in production (`dialTcp`): an OrivonError whose words carry the address and the port, and the system's word as its platform code. */
const refusedByTheAdapter = (): Promise<never> => Promise.reject(fail('unreachable', 'could not connect to 127.0.0.1:23457', undefined, 'ECONNREFUSED'))
/** The system's own error, raw, as a dial the adapter does not word would reject with. */
const refusedByTheSystem = (): Promise<never> => Promise.reject(Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:23457'), { code: 'ECONNREFUSED' }))

/** Everything a page reads of a refusal: the code, the words, the system's word and the handle the error names. */
const seenByThePage = (error: { code: string, message: string, platformCode?: string, handleId?: string }): Record<string, unknown> =>
  ({ code: error.code, message: error.message, platformCode: error.platformCode, handleId: error.handleId })

async function brokerWith (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
  const broker = createBroker(baseDeps(deps))
  const patterns = [`127.0.0.1:${RANGE}`, `[::1]:${RANGE}`, `localhost:${RANGE}`, `0.0.0.0:${RANGE}`]
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: patterns }, https: { connect: [`localhost:${RANGE}`, `127.0.0.1:${RANGE}`] } } }))
  await broker.grant(APP, 'tcp.connect', patterns)
  await broker.grant(APP, 'https.connect', [`localhost:${RANGE}`, `127.0.0.1:${RANGE}`])
  return broker
}

describe('orivon.net.connect and connectSecure keep apps off Orivon\'s own loopback ports', () => {
  it.each(['127.0.0.1', '::1', 'localhost'])('refuses %s on a held port even though the loopback grant covers it, as a port nothing listens on, and dials nothing', async (host) => {
    const dial = vi.fn(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort })

    const error = await rejection(broker.net.connect(APP, { host, port: OWN_PORT }))

    expect(error.code).toBe('unreachable')
    expect(error.message).toBe('the network operation failed')
    expect(error.platformCode).toBe('ECONNREFUSED')
    expect(dial).not.toHaveBeenCalled()
  })

  // The adapter words a refused dial with the address it tried, and the broker puts every dial's refusal in one set of words, so the answer of a closed port is the answer of a held one in every field a page reads.
  it.each(['127.0.0.1', '::1', 'localhost'])('answers a held port and a free closed port alike for %s, in every field a page reads', async (host) => {
    for (const refused of [refusedByTheAdapter, refusedByTheSystem]) {
      const dial = vi.fn(refused)
      const broker = await brokerWith({ dial, ownLoopbackPort })

      const closed = await rejection(broker.net.connect(APP, { host, port: OTHER_PORT }))
      const held = await rejection(broker.net.connect(APP, { host, port: OWN_PORT }))

      expect(dial).toHaveBeenCalledTimes(1)
      expect(seenByThePage(held)).toEqual(seenByThePage(closed))
      expect(seenByThePage(held)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
      expect(closed.message).not.toMatch(/127\.0\.0\.1|::1|2345\d/)
    }
  })

  it('keeps the words of a dial that failed for another reason than a refusal: a timeout is a timeout, held ports or not', async () => {
    const timedOut = vi.fn(async () => { throw fail('timeout', 'connecting to port 23457 exceeded 30000ms') })
    const broker = await brokerWith({ dial: timedOut, ownLoopbackPort })

    const error = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT }))

    expect([error.code, error.message]).toEqual(['timeout', 'connecting to port 23457 exceeded 30000ms'])
  })

  // A name is no way around the rule: an address-literal pattern authorises a name that resolves to that address, and the port is judged on the address that would be dialled.
  it.each([['127.0.0.1', '127.0.0.1'], ['::1', '[::1]'], ['0.0.0.0', '0.0.0.0']])('refuses a name that resolves to %s on a held port as any failed dial to this computer under a name is, and dials nothing', async (address, pattern) => {
    const dial = vi.fn(refusedByTheAdapter)
    const broker = createBroker(baseDeps({ dial, ownLoopbackPort, resolve: async () => [address] }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: [`${pattern}:${RANGE}`] } } }))
    await broker.grant(APP, 'tcp.connect', [`${pattern}:${RANGE}`])

    const byAddress = await rejection(broker.net.connect(APP, { host: address, port: OWN_PORT }))
    const byName = await rejection(broker.net.connect(APP, { host: 'nas.example', port: OWN_PORT }))

    expect(dial).not.toHaveBeenCalled()
    expect(seenByThePage(byName)).toEqual(seenByThePage(byAddress))
    expect([byName.code, byName.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
    const closed = await rejection(broker.net.connect(APP, { host: 'nas.example', port: OTHER_PORT }))
    expect(dial).toHaveBeenCalledTimes(1)
    expect(seenByThePage(byName)).toEqual(seenByThePage(closed))
  })

  it('tells a caller whose grant does not cover the address nothing about a held port: it is denied as any uncovered port is', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = createBroker(baseDeps({ dial, ownLoopbackPort }))
    const narrow = ['127.0.0.1:20000-23000']
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: narrow } } }))
    await broker.grant(APP, 'tcp.connect', narrow)

    const held = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))
    const uncovered = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT }))

    expect(held.code).toBe('denied')
    expect({ code: held.code, message: held.message, platformCode: held.platformCode }).toEqual({ code: uncovered.code, message: uncovered.message, platformCode: uncovered.platformCode })
    expect(dial).not.toHaveBeenCalled()
  })

  it('refuses a held port at the place a dial to a closed one would happen: an origin at its socket allowance is told limit, held or not', async () => {
    const dial = vi.fn(async () => okSocket())
    const patterns = [`127.0.0.1:${RANGE}`]
    const broker = createBroker(baseDeps({ dial, ownLoopbackPort }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: patterns }, concurrentSockets: 1 } }))
    await broker.grant(APP, 'tcp.connect', patterns)
    const first = await broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT })

    expect((await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT }))).code).toBe('limit')
    expect((await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))).code).toBe('limit')

    await first.close()
    expect((await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))).code).toBe('unreachable')
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it.each(['127.0.0.1', '::1', 'localhost'])('still reaches %s on another loopback port', async (host) => {
    const dial = vi.fn(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort })

    const socket = await broker.net.connect(APP, { host, port: OTHER_PORT })

    expect(socket.id).toEqual(expect.any(String))
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it.each(['127.0.0.1', 'localhost'])('connectSecure refuses %s on a held port as a port nothing listens on, and reaches another', async (host) => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = await brokerWith({ dialSecure, ownLoopbackPort })

    const error = await rejection(broker.net.connectSecure(APP, { host, port: OWN_PORT, rejectUnauthorized: false }))
    expect([error.code, error.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
    expect(dialSecure).not.toHaveBeenCalled()

    await broker.net.connectSecure(APP, { host, port: OTHER_PORT, rejectUnauthorized: false })
    expect(dialSecure).toHaveBeenCalledTimes(1)
  })

  it.each(['127.0.0.1', 'localhost'])('connectSecure answers a held port and a free closed port alike for %s, in every field a page reads', async (host) => {
    const dialSecure = vi.fn(refusedByTheSystem)
    const broker = await brokerWith({ dialSecure, ownLoopbackPort })

    const closed = await rejection(broker.net.connectSecure(APP, { host, port: OTHER_PORT, rejectUnauthorized: false }))
    const held = await rejection(broker.net.connectSecure(APP, { host, port: OWN_PORT, rejectUnauthorized: false }))

    expect(dialSecure).toHaveBeenCalledTimes(1)
    expect(seenByThePage(held)).toEqual(seenByThePage(closed))
    expect(seenByThePage(held)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
  })

  it('connectSecure judges a held port in the order a connection to a closed port is: a grant that does not cover it is denied, and an origin at its allowance is told limit', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const narrow = ['127.0.0.1:20000-23000']
    const broker = createBroker(baseDeps({ dialSecure, ownLoopbackPort }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: narrow }, concurrentSockets: 1 } }))
    await broker.grant(APP, 'https.connect', narrow)

    const held = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, rejectUnauthorized: false }))
    const uncovered = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OTHER_PORT, rejectUnauthorized: false }))
    expect(held.code).toBe('denied')
    expect(seenByThePage(held)).toEqual(seenByThePage(uncovered))

    const wide = [`127.0.0.1:${RANGE}`]
    const broker2 = createBroker(baseDeps({ dialSecure, ownLoopbackPort }))
    broker2.registerApp(APP, manifestWith({ net: { https: { connect: wide }, concurrentSockets: 1 } }))
    await broker2.grant(APP, 'https.connect', wide)
    const first = await broker2.net.connectSecure(APP, { host: '127.0.0.1', port: OTHER_PORT, rejectUnauthorized: false })
    expect((await rejection(broker2.net.connectSecure(APP, { host: '127.0.0.1', port: OTHER_PORT, rejectUnauthorized: false }))).code).toBe('limit')
    expect((await rejection(broker2.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, rejectUnauthorized: false }))).code).toBe('limit')
    await first.close()
    expect((await rejection(broker2.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, rejectUnauthorized: false }))).code).toBe('unreachable')
    expect(dialSecure).toHaveBeenCalledTimes(1)
  })

  // A name the handshake binds is dialled at the addresses it resolves to, unchecked: the port is judged on what it resolves to, as a connection's is.
  it.each(['127.0.0.1', '0.0.0.0'])('connectSecure refuses a name that resolves to %s on a held port as any failed dial to this computer under a name is, and dials nothing', async (address) => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = createBroker(baseDeps({ dialSecure, ownLoopbackPort, resolve: async () => [address] }))
    const patterns = [`nas.example:${RANGE}`]
    broker.registerApp(APP, manifestWith({ net: { https: { connect: patterns } } }))
    await broker.grant(APP, 'https.connect', patterns)

    const held = await rejection(broker.net.connectSecure(APP, { host: 'nas.example', port: OWN_PORT }))

    expect(dialSecure).not.toHaveBeenCalled()
    expect(seenByThePage(held)).toEqual({ code: 'unreachable', message: 'could not resolve nas.example', platformCode: 'net::ERR_NAME_NOT_RESOLVED', handleId: undefined })
    await broker.net.connectSecure(APP, { host: 'nas.example', port: OTHER_PORT })
    expect(dialSecure).toHaveBeenCalledTimes(1)
    dialSecure.mockRejectedValueOnce(Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }))
    expect(seenByThePage(await rejection(broker.net.connectSecure(APP, { host: 'nas.example', port: OTHER_PORT })))).toEqual(seenByThePage(held))
  })

  it('a held port on a public address is an ordinary connect: the rule is about this machine', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = createBroker(baseDeps({ dial, ownLoopbackPort }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: [`93.184.216.34:${String(OWN_PORT)}`] } } }))
    await broker.grant(APP, 'tcp.connect', [`93.184.216.34:${String(OWN_PORT)}`])

    await broker.net.connect(APP, { host: '93.184.216.34', port: OWN_PORT })

    expect(dial).toHaveBeenCalledTimes(1)
  })

  it('reads the held ports live: a port held after the broker was built is refused from then on', async () => {
    const held = new Set<number>()
    const broker = await brokerWith({ ownLoopbackPort: (port) => held.has(port) })

    await broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT })
    held.add(OWN_PORT)

    expect((await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))).code).toBe('unreachable')
  })
})

// A port an installed integration's declaration lists for its page's listeners is held for that integration: any other principal that holds
// `localhost:*` is refused it, whatever the grant covers, and the integration itself is not.
describe('a port an integration declares is reached by that integration alone', () => {
  const NODE = 'integration:https://nodes.example#node'
  const PEER = 'integration:https://other.example#thing'
  const DECLARED = 24_451
  const everyLocalPort = ['localhost:*', '127.0.0.1:*']
  const ownLoopbackPortOf = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })

  async function holders (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
    const broker = createBroker(baseDeps({ ownLoopbackPort: ownLoopbackPortOf, ...deps }))
    for (const holder of [APP, NODE, PEER]) {
      broker.registerApp(holder, manifestWith({ net: { tcp: { connect: everyLocalPort }, https: { connect: everyLocalPort } } }))
      await broker.grant(holder, 'tcp.connect', everyLocalPort)
      await broker.grant(holder, 'https.connect', everyLocalPort)
    }
    return broker
  }

  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port with a localhost:* grant, and dials nothing', async (_who, holder) => {
    const dial = vi.fn(async () => okSocket())
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = await holders({ dial, dialSecure })

    for (const host of ['127.0.0.1', 'localhost']) {
      const refused = await rejection(broker.net.connect(holder, { host, port: DECLARED }))
      expect({ code: refused.code, platformCode: refused.platformCode }).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
      expect((await rejection(broker.net.connectSecure(holder, { host, port: DECLARED, rejectUnauthorized: false }))).code).toBe('unreachable')
    }
    expect(dial).not.toHaveBeenCalled()
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it('serves the declaring integration its own port, and every caller the ports next to it', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await holders({ dial })

    expect((await broker.net.connect(NODE, { host: '127.0.0.1', port: DECLARED })).id).toEqual(expect.any(String))
    for (const holder of [APP, NODE, PEER]) expect((await broker.net.connect(holder, { host: '127.0.0.1', port: DECLARED + 1 })).id).toEqual(expect.any(String))
    expect(dial).toHaveBeenCalledTimes(4)
  })
})

// The integrations an origin offers are one package: its reader dials the port its node page declares. The grant it holds for that is the broker's own check, as
// for any caller, and a pattern that names the port is never a reason to be let through.
describe('a port an integration declares is reached by the integrations of its own package', () => {
  const NODE = 'integration:https://nodes.example#node'
  const READER = 'integration:https://nodes.example#reader'
  const STRANGER = 'integration:https://other.example#reader'
  const DECLARED = 1_633
  const pattern = [`localhost:${String(DECLARED)}`]
  const ownLoopbackPortOf = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })

  async function holders (deps: Partial<CreateBrokerOptions>, granted: readonly string[]): Promise<Broker> {
    const broker = createBroker(baseDeps({ ownLoopbackPort: ownLoopbackPortOf, ...deps }))
    for (const holder of [NODE, READER, STRANGER]) {
      if (!granted.includes(holder)) continue
      broker.registerApp(holder, manifestWith({ net: { tcp: { connect: pattern } } }))
      await broker.grant(holder, 'tcp.connect', pattern)
    }
    return broker
  }

  it('lets the reader of the package dial the node\'s port with the pattern its declaration lists', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await holders({ dial }, [NODE, READER])

    expect((await broker.net.connect(READER, { host: 'localhost', port: DECLARED })).id).toEqual(expect.any(String))
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it('refuses an integration of another origin whose own pattern names the port, and dials nothing', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await holders({ dial }, [NODE, READER, STRANGER])

    expect((await rejection(broker.net.connect(STRANGER, { host: 'localhost', port: DECLARED }))).code).toBe('unreachable')
    expect(dial).not.toHaveBeenCalled()
  })

  it('still asks the reader for a grant: a sibling that holds no pattern for the port is refused as any caller is', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await holders({ dial }, [NODE])

    expect((await rejection(broker.net.connect(READER, { host: 'localhost', port: DECLARED }))).code).toBe('denied')
    expect(dial).not.toHaveBeenCalled()
  })
})
