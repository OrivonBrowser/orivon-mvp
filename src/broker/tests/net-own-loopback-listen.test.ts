import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedSecureServer, okListenedServer } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// A port an installed integration's declaration lists for its page's listeners is held for that integration, a listener as much as a connection or a
// socket: any other principal that holds `tcp.listen` on a range with that port is refused it, so it cannot take the place of the listener main and the
// integration's own page reach on that port. The ports around it, and the integration's own bind, are not affected.

const NODE = 'integration:https://nodes.example#node'
const PEER = 'integration:https://other.example#thing'
const DECLARED = 24_451
const RANGE = '24000-24999'
const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }
const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })

async function holders (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
  const broker = createBroker(baseDeps({ ownLoopbackPort, ...deps }))
  for (const holder of [APP, NODE, PEER]) {
    broker.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: [RANGE], network: [RANGE] } } } }))
    await broker.grant(holder, 'tcp.listen.local', [RANGE])
    await broker.grant(holder, 'tcp.listen.network', [RANGE])
  }
  return broker
}

describe('a port an integration declares is listened on by that integration alone', () => {
  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port, local or network, plain or secure, and opens no listener', async (_who, holder) => {
    const listen = vi.fn(async () => okListenedServer())
    const listenSecure = vi.fn(async () => okListenedSecureServer())
    const broker = await holders({ listen, listenSecure })

    for (const scope of ['local', 'network'] as const) {
      expect((await rejection(broker.net.listen(holder, { port: DECLARED, scope }))).code).toBe('denied')
      expect((await rejection(broker.net.listenSecure(holder, { port: DECLARED, scope, ...TLS }))).code).toBe('denied')
    }
    expect(listen).not.toHaveBeenCalled()
    expect(listenSecure).not.toHaveBeenCalled()
  })

  it('serves the declaring integration its own port, and every caller the ports next to it and any free port', async () => {
    const listen = vi.fn(async () => okListenedServer({ localPort: DECLARED }))
    const broker = await holders({ listen })

    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    for (const holder of [APP, NODE, PEER]) {
      await broker.net.listen(holder, { port: DECLARED + 1, scope: 'local' })
      await broker.net.listen(holder, { port: 0, scope: 'local' })
    }
    expect(listen).toHaveBeenCalledTimes(7)
  })

  it('reads the held ports live: a port held after the call is refused from then on', async () => {
    const held = new Set<number>()
    const listen = vi.fn(async () => okListenedServer())
    const broker = await holders({ listen, ownLoopbackPort: (port) => held.has(port) })

    await broker.net.listen(PEER, { port: DECLARED, scope: 'local' })
    held.add(DECLARED)
    expect((await rejection(broker.net.listen(PEER, { port: DECLARED, scope: 'local' }))).code).toBe('denied')
    expect(listen).toHaveBeenCalledTimes(1)
  })
})
