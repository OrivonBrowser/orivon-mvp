// A DNS question over HTTPS on a connection the route opened: answered however fast the server is, and ended by the
// handshake's own error, the ten seconds or the caller, whichever comes first.

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DNS_MESSAGE_TYPE, postThroughRoute } from '../dns-https.js'
import type { Route } from '../../route/provider.js'
import { answeringPeer, mutePeer, openTo } from '../../route/tests/handshake-peers.test-helpers.js'
import type { Peer } from '../../route/tests/handshake-peers.test-helpers.js'
import { generateTlsFixture } from './tls-adapter.test-helpers.js'
import type { TlsFixture } from './tls-adapter.test-helpers.js'

vi.mock('node:tls', async (original) => {
  const { heldAfterConnect } = await import('../../route/tests/handshake-peers.test-helpers.js')
  return heldAfterConnect(await original())
})

const to = (port: number): Route => ({ provider: { connect: async () => await openTo(port) } }) as unknown as Route
const URL_OF_IT = 'https://localhost/dns-query'
const QUESTION = Uint8Array.of(1, 2, 3)
const never = new AbortController().signal

describe('postThroughRoute', () => {
  let fixture: TlsFixture
  let peer: Peer
  beforeAll(async () => {
    fixture = generateTlsFixture()
    peer = await answeringPeer(fixture)
  })
  afterEach(() => { vi.restoreAllMocks() })
  afterAll(async () => { await peer.close() })

  it('loses no question to a server that answers before the next tick', async () => {
    for (let n = 0; n < 10; n++) expect(await postThroughRoute(to(peer.port), URL_OF_IT, QUESTION, never, fixture.caCert)).toEqual(QUESTION)
  })

  it('asks for the message type, so that the server above answers in it', () => { expect(DNS_MESSAGE_TYPE).toBe('application/dns-message') })

  it('says of a certificate, or of a connection that ends, what the handshake said', async () => {
    await expect(postThroughRoute(to(peer.port), 'https://other.test/dns-query', QUESTION, never, fixture.caCert)).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    const closing = await mutePeer('end')
    await expect(postThroughRoute(to(closing.port), URL_OF_IT, QUESTION, never, fixture.caCert))
      .rejects.toMatchObject({ code: 'ECONNRESET', message: 'Client network socket disconnected before secure TLS connection was established' })
    await closing.close()
  })

  it('is given up at its time limit, and at once when the caller gives up, leaving no connection', async () => {
    const silent = await mutePeer('nothing')
    const timeout = AbortSignal.timeout.bind(AbortSignal)
    const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(100))
    await expect(postThroughRoute(to(silent.port), URL_OF_IT, QUESTION, never, fixture.caCert)).rejects.toMatchObject({ code: 'ETIMEOUT' })
    expect(limit).toHaveBeenCalledWith(10_000)
    limit.mockRestore()

    const given = new AbortController()
    const answer = postThroughRoute(to(silent.port), URL_OF_IT, QUESTION, given.signal, fixture.caCert)
    setTimeout(() => { given.abort() }, 100)
    await expect(answer).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' })
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()
  }, 3_000)
})
