// Every control call that can make this computer send something carries the way of the page that made it.

import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlEvent } from '../ipc.js'
import { envelope, fakePortPair, fakeTransport, frameFor } from './ipc.test-helpers.js'

const APP = 'https://app.example'
const PEM = 'not parsed here: the broker is a stand-in'

/** The calls that open a socket, ask for a name or run a page's script elsewhere, with a payload each accepts. */
const CALLS: ReadonlyArray<readonly [string, unknown]> = [
  ['net.connect', { host: 'peer.example', port: 443 }],
  ['net.connectSecure', { host: 'peer.example', port: 443 }],
  ['net.udpBind', { port: 0 }],
  ['net.listen', { port: 0 }],
  ['net.listenSecure', { port: 0, key: PEM, cert: PEM }],
  ['net.lookup', { hostname: 'peer.example' }],
  ['net.resolve', { hostname: 'peer.example', type: 'MX' }],
  ['web.openContext', { origin: 'https://context.example' }],
  ['web.evaluate', { id: 'a', script: '1' }],
  ['trust.websiteScore', { address: 'ipfs://bafy' }],
  ['trust.mark', { of: 'ipfs://bafy' }]
]

/** A broker whose every method records what it was given and refuses. */
function recording (): { broker: Broker, given: unknown[][], score: (...args: unknown[]) => Promise<never> } {
  const given: unknown[][] = []
  const refuse = async (...args: unknown[]): Promise<never> => { given.push(args); throw fail('denied', 'recorded') }
  const all = new Proxy({}, { get: () => refuse })
  return { broker: { net: all, web: all, trust: { requireScoreGrant: () => {} }, use: { requireStandardOn: () => {}, standardOff: () => false } } as unknown as Broker, given, score: refuse }
}

const ask = async (method: string, payload: unknown, wayOf: (sender: unknown, origin: string) => string) => {
  const { broker, given, score } = recording()
  const event: ControlEvent = frameFor(APP)
  const response = await handleControlRequest(broker, event, envelope(method, payload), fakeTransport(fakePortPair().pair), undefined, { requestGrant: undefined, websiteScore: score, websiteMark: score } as never, undefined, undefined, undefined, undefined, wayOf)
  return { event, given, response }
}

describe('the way of the page that calls', () => {
  it.each(CALLS)('goes with %s', async (method, payload) => {
    const wayOf = vi.fn(() => 'nym')
    const { event, given, response } = await ask(method, payload, wayOf)
    expect(response, JSON.stringify(response)).toMatchObject({ ok: false, code: 'denied' })
    expect(given).toHaveLength(1)
    expect(given[0]?.[0]).toBe(APP)
    expect(given[0]?.[2]).toBe('nym')
    expect(wayOf).toHaveBeenCalledExactlyOnceWith(event.sender, APP)
  })

  it('goes with the question for this computer\'s own addresses, which a tunnel hides', async () => {
    const { given } = await ask('net.localAddresses', undefined, () => 'socks5')
    expect(given).toEqual([[APP, 'socks5']])
  })

  it('is read when the call arrives, before it waits for anything', async () => {
    const asked: string[] = []
    const { broker, given } = recording()
    const limiter = { tryConsume: () => { asked.push('limiter'); return true }, consume: async () => { asked.push('limiter'); return true } }
    void handleControlRequest(broker, frameFor(APP), envelope('net.lookup', { hostname: 'peer.example' }), undefined, limiter as never, undefined, undefined, undefined, undefined, undefined, () => { asked.push('way'); return 'nym' })
    expect(asked[0]).toBe('way')
    expect(given).toEqual([])
  })
})
