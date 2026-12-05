import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// A loopback grant reaches the person's own services, never the loopback
// listeners Orivon runs itself (the verifier, held local nodes, route fronts):
// those are kept from pages by the webRequest gate, which an orivon.net socket
// never passes through, so the broker refuses them where it decides.

const OWN_PORT = 23456
const OTHER_PORT = 23457
const RANGE = '20000-32767'
const ownLoopbackPort: NonNullable<CreateBrokerOptions['ownLoopbackPort']> = (port) => port === OWN_PORT

async function brokerWith (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
  const broker = createBroker(baseDeps(deps))
  const patterns = [`127.0.0.1:${RANGE}`, `[::1]:${RANGE}`, `localhost:${RANGE}`, `0.0.0.0:${RANGE}`]
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: patterns }, https: { connect: [`localhost:${RANGE}`, `127.0.0.1:${RANGE}`] } } }))
  await broker.grant(APP, 'tcp.connect', patterns)
  await broker.grant(APP, 'https.connect', [`localhost:${RANGE}`, `127.0.0.1:${RANGE}`])
  return broker
}

describe('orivon.net.connect and connectSecure keep apps off Orivon\'s own loopback ports', () => {
  it.each(['127.0.0.1', '::1', 'localhost'])('refuses %s on a held port even though the loopback grant covers it, and dials nothing', async (host) => {
    const dial = vi.fn(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort })

    const error = await rejection(broker.net.connect(APP, { host, port: OWN_PORT }))

    expect(error.code).toBe('denied')
    expect(error.platformCode).toBeUndefined()
    expect(dial).not.toHaveBeenCalled()
  })

  it.each(['127.0.0.1', '::1', 'localhost'])('still reaches %s on another loopback port', async (host) => {
    const dial = vi.fn(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort })

    const socket = await broker.net.connect(APP, { host, port: OTHER_PORT })

    expect(socket.id).toEqual(expect.any(String))
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it.each(['127.0.0.1', 'localhost'])('connectSecure refuses %s on a held port and reaches another', async (host) => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = await brokerWith({ dialSecure, ownLoopbackPort })

    const error = await rejection(broker.net.connectSecure(APP, { host, port: OWN_PORT, rejectUnauthorized: false }))
    expect(error.code).toBe('denied')
    expect(dialSecure).not.toHaveBeenCalled()

    await broker.net.connectSecure(APP, { host, port: OTHER_PORT, rejectUnauthorized: false })
    expect(dialSecure).toHaveBeenCalledTimes(1)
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

    expect((await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))).code).toBe('denied')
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
      expect((await rejection(broker.net.connect(holder, { host, port: DECLARED }))).code).toBe('denied')
      expect((await rejection(broker.net.connectSecure(holder, { host, port: DECLARED, rejectUnauthorized: false }))).code).toBe('denied')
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

    expect((await rejection(broker.net.connect(STRANGER, { host: 'localhost', port: DECLARED }))).code).toBe('denied')
    expect(dial).not.toHaveBeenCalled()
  })

  it('still asks the reader for a grant: a sibling that holds no pattern for the port is refused as any caller is', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await holders({ dial }, [NODE])

    expect((await rejection(broker.net.connect(READER, { host: 'localhost', port: DECLARED }))).code).toBe('denied')
    expect(dial).not.toHaveBeenCalled()
  })
})
