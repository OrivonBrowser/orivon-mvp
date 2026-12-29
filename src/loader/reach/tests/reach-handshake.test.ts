// nodeReachDial over a route, during the TLS handshake with the granted host: a server that answers at once loses no
// request, and a handshake that fails, stalls, or is no longer wanted ends the request as it would on a direct dial.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { generateTlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { answeringPeer, mutePeer, openTo } from '../../../broker/route/tests/handshake-peers.test-helpers.js'
import type { Peer } from '../../../broker/route/tests/handshake-peers.test-helpers.js'
import { nodeReachDial } from '../reach.js'

vi.mock('node:tls', async (original) => {
  const { heldAfterConnect } = await import('../../../broker/route/tests/handshake-peers.test-helpers.js')
  return heldAfterConnect(await original())
})

const to = (port: number): RouteProvider => ({ connect: async () => await openTo(port) })
const REQUEST = 'https://localhost:9/x'

describe('nodeReachDial over a route, during the handshake', () => {
  let fixture: TlsFixture
  let peer: Peer
  beforeAll(async () => {
    fixture = generateTlsFixture()
    peer = await answeringPeer(fixture)
  })
  afterAll(async () => { await peer.close() })

  it('loses no request to a server that answers before the next tick', async () => {
    const route = to(peer.port)
    const dial = nodeReachDial({ ca: fixture.caCert, routeProvider: () => route })
    for (let n = 0; n < 10; n++) expect(await (await dial(new Request(REQUEST), 'localhost', 9)).text()).toBe('answered')
  })

  it('says of a certificate what the handshake said', async () => {
    const route = to(peer.port)
    await expect(nodeReachDial({ ca: fixture.caCert, routeProvider: () => route })(new Request('https://other.test/x'), 'other.test', 443))
      .rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    await expect(nodeReachDial({ routeProvider: () => route })(new Request(REQUEST), 'localhost', 9))
      .rejects.toMatchObject({ code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })
  })

  it('fails when the far end closes instead', async () => {
    for (const [does, message] of [['end', 'Client network socket disconnected before secure TLS connection was established'], ['reset', 'read ECONNRESET']] as const) {
      const closing = await mutePeer(does)
      const route = to(closing.port)
      await expect(nodeReachDial({ ca: fixture.caCert, routeProvider: () => route })(new Request(REQUEST), 'localhost', 9)).rejects.toMatchObject({ code: 'ECONNRESET', message })
      await closing.close()
    }
  })

  it('is cut after the idle time when the far end says nothing, and leaves no connection', async () => {
    const silent = await mutePeer('nothing')
    const route = to(silent.port)
    const dial = nodeReachDial({ ca: fixture.caCert, routeProvider: () => route, idleTimeoutMs: 150 })
    await expect(dial(new Request(REQUEST), 'localhost', 9)).rejects.toThrow('reach to localhost:9 carried no bytes for 150ms')
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()
  }, 3_000)

  it('ends at once when the page gives the request up, and leaves no connection', async () => {
    const silent = await mutePeer('nothing')
    const route = to(silent.port)
    const given = new AbortController()
    const dial = nodeReachDial({ ca: fixture.caCert, routeProvider: () => route })
    const answer = dial(new Request(REQUEST, { signal: given.signal }), 'localhost', 9)
    setTimeout(() => { given.abort() }, 100)
    await expect(answer).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' })
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()
  }, 3_000)

  it('ends when the app\'s way to the network changes, and is not sent when it changed with the handshake\'s last bytes', async () => {
    const silent = await mutePeer('nothing')
    let route = to(silent.port)
    const dial = nodeReachDial({ ca: fixture.caCert, routeProvider: () => route })
    const waiting = dial(new Request(REQUEST), 'localhost', 9)
    setTimeout(() => { route = to(silent.port) }, 100)
    await expect(waiting).rejects.toThrow('the way this app reaches the network changed')
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()

    const first = to(peer.port)
    let asked = 0
    // Judged before the body is read and where it is dialled; the third time is as the request is about to be sent.
    const moving = nodeReachDial({ ca: fixture.caCert, routeProvider: () => ++asked <= 2 ? first : to(peer.port) })
    await expect(moving(new Request(REQUEST), 'localhost', 9)).rejects.toThrow('the way this app reaches the network changed')
  }, 5_000)
})
