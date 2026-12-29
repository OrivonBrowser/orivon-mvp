// The handshake over a connection that is open already: what it hands over, and that nothing it gives up stays open.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { generateTlsFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import { secureOver } from '../secured-stream.js'
import { answeringPeer, mutePeer, openTo } from './handshake-peers.test-helpers.js'
import type { Peer } from './handshake-peers.test-helpers.js'

describe('secureOver', () => {
  let fixture: TlsFixture
  let peer: Peer
  beforeAll(async () => {
    fixture = generateTlsFixture()
    peer = await answeringPeer(fixture)
  })
  afterAll(async () => { await peer.close() })
  const options = (): { ca: string, servername: string } => ({ ca: fixture.caCert, servername: 'localhost' })

  it('hands the stream over secure, keeps its timeout set, and lets go of the signal', async () => {
    const limit = new AbortController()
    const secure = await secureOver(await openTo(peer.port), options(), { signal: limit.signal, idle: { ms: 60, error: () => new Error('idle') } })
    expect(secure.authorized).toBe(true)
    expect(secure.timeout).toBe(60)
    limit.abort()
    await new Promise((resolve) => { secure.once('timeout', resolve) })
    expect(secure.destroyed, 'the signal or the timeout still ends the stream').toBe(false)
    secure.destroy()
  })

  it('closes the connection under a handshake that failed, was silent or was given up, also when it was given up before', async () => {
    const wrong = await openTo(peer.port)
    await expect(secureOver(wrong, { ca: fixture.caCert, servername: 'other.test' })).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    expect(wrong.destroyed).toBe(true)

    const silent = await mutePeer('nothing')
    const quiet = await openTo(silent.port)
    await expect(secureOver(quiet, options(), { idle: { ms: 50, error: () => new Error('nothing came') } })).rejects.toThrow('nothing came')
    expect(quiet.destroyed).toBe(true)
    for (const signal of [AbortSignal.abort('no'), AbortSignal.timeout(50)]) {
      const carrier = await openTo(silent.port)
      await expect(secureOver(carrier, options(), { signal })).rejects.toMatchObject({ name: 'AbortError', code: 'ABORT_ERR' })
      expect(carrier.destroyed).toBe(true)
    }
    await vi.waitFor(() => { expect(silent.held()).toBe(0) })
    await silent.close()
  })

  it('fails when the connection is closed under it without a word, and when the options cannot be used', async () => {
    const silent = await mutePeer('nothing')
    const carrier = await openTo(silent.port)
    const waiting = secureOver(carrier, options())
    setTimeout(() => { carrier.destroy() }, 50)
    await expect(waiting).rejects.toMatchObject({ code: 'ECONNRESET', message: 'socket hang up' })
    const unusable = await openTo(silent.port)
    await expect(secureOver(unusable, { ...options(), key: 'no key' })).rejects.toThrow()
    expect(unusable.destroyed).toBe(true)
    await silent.close()
  })
})
