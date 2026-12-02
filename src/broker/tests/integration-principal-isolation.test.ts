// An integration principal is a key of the net path alone. Every other capability keys on the broker's `canonical`, which
// refuses a string that is not an origin, so a principal reaches no storage, derived identity, secret, web context, embed,
// trust or fetch check. The same holds for a principal that only looks like one.

import { describe, expect, it } from 'vitest'
import { rejection, thrown } from '../handles/tests/handles.test-helpers.js'
import { baseDeps } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker } from '../broker-contracts.js'

const PRINCIPALS = ['integration:https://x.example#node', 'integration:https://x.example#btc', 'integration:file:///home/me/page.html#node']

function brokerHoldingEverything (): Broker {
  return createBroker(baseDeps({ integrationEgress: { holds: () => true } }))
}

describe('every capability but the net path refuses an integration principal', () => {
  it.each(PRINCIPALS)('answers %s with internal everywhere a key is derived', async (principal) => {
    const broker = brokerHoldingEverything()
    const bytes = new Uint8Array([1])

    const refused: Array<() => Promise<unknown>> = [
      async () => await broker.fs.readFile(principal, 'a.txt'),
      async () => await broker.fs.writeFile(principal, 'a.txt', bytes),
      async () => await broker.fs.mkdir(principal, 'dir'),
      async () => await broker.fs.readdir(principal, '.'),
      async () => await broker.fs.stat(principal, 'a.txt'),
      async () => await broker.fs.rm(principal, 'a.txt'),
      async () => await broker.fs.open(principal, 'a.txt', 'r'),
      async () => await broker.id.publicKey(principal, { curve: 'ed25519' }),
      async () => await broker.id.sign(principal, { curve: 'ed25519', payload: bytes }),
      async () => await broker.secrets.encrypt(principal, bytes),
      async () => await broker.secrets.decrypt(principal, bytes),
      async () => await broker.web.openContext(principal, { origin: 'https://other.example' }),
      async () => await broker.embed.setScript(principal, { source: 'x' }),
      async () => await broker.net.udpBind(principal, { port: 0 }),
      async () => await broker.net.listen(principal, { port: 0 }),
      async () => await broker.net.listenSecure(principal, { port: 0 })
    ]
    for (const call of refused) expect((await rejection(call())).code).toBe('internal')

    expect(thrown(() => { broker.trust.requireScoreGrant(principal) }).code).toBe('internal')
    expect(thrown(() => { broker.fetch.requireFetchGrant(principal) }).code).toBe('internal')
    expect(thrown(() => broker.fetch.acquire(principal)).code).toBe('internal')
    expect(thrown(() => broker.fs.confineSync(principal, 'a.txt')).code).toBe('internal')
  })

  it('reads no grants, manifest or socket allowance for one', async () => {
    const broker = brokerHoldingEverything()
    expect((await rejection(broker.app.grants(PRINCIPALS[0] ?? ''))).code).toBe('internal')
    expect((await rejection(broker.app.manifest(PRINCIPALS[0] ?? ''))).code).toBe('internal')
    expect((await rejection(broker.grant(PRINCIPALS[0] ?? '', 'tcp.connect', ['*:*']))).code).toBe('internal')
    expect(broker.app.isRegisteredSync(PRINCIPALS[0] ?? '')).toBe(false)
    expect(broker.app.hasGrantsSync(PRINCIPALS[0] ?? '')).toBe(false)
  })

  it('does not let a principal borrow its offering site\'s grants, nor the site the principal\'s', async () => {
    const broker = brokerHoldingEverything()
    broker.registerApp('https://x.example', { orivonApiVersion: 0, id: 'org.orivon.test', name: 'Site', version: '1.0.0', entry: '/index.html', capabilities: { net: { tcp: { connect: ['93.184.216.34:443'] } } } })
    await broker.grant('https://x.example', 'tcp.connect', ['93.184.216.34:443'])

    expect((await rejection(broker.fs.readFile('integration:https://x.example#node', 'a.txt'))).code).toBe('internal')
    const socket = await broker.net.connect('integration:https://x.example#node', { host: '93.184.216.34', port: 8333 })
    expect(broker.app.grantedPatternsSync('https://x.example', 'tcp.connect')).toEqual(['93.184.216.34:443'])
    await socket.close()
  })
})
