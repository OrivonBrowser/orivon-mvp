// The roots this computer's own store adds, over real TLS: they vouch for a server the caller marks as a peer on the internet and for no other, whichever way the bytes go.

import { connect } from 'node:net'
import { createSecureContext, createServer, getCACertificates } from 'node:tls'
import type { Server } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { SecureDialOptions, SecureDialTarget } from '../../broker-contracts.js'
import { dialSecureThroughRoute } from '../../route/routed-secure.js'
import type { ComputerRoots } from '../computer-roots.js'
import { createDialTls } from '../tls-adapter.js'
import { generateClientCertFixture, generateTlsFixture } from './tls-adapter.test-helpers.js'
import type { ClientCertFixture, TlsFixture } from './tls-adapter.test-helpers.js'

let fixture: TlsFixture
let client: ClientCertFixture
let server: Server
let port: number
/** A store that adds the fixture's authority, as a program that inspects HTTPS adds its own. */
let store: ComputerRoots
const EMPTY: ComputerRoots = { context: async () => undefined, extra: async () => [] }

beforeAll(async () => {
  fixture = generateTlsFixture()
  client = generateClientCertFixture()
  const context = createSecureContext({ ca: [...getCACertificates('default'), fixture.caCert] })
  store = { context: async () => context, extra: async () => [fixture.caCert] }
  server = createServer({ cert: fixture.leafCert, key: fixture.leafKey, requestCert: true, rejectUnauthorized: false, ca: client.caCert }, (socket) => {
    socket.on('error', () => {})
    socket.end(socket.authorized ? 'known client' : 'hello')
  })
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as { port: number }).port
})

afterAll(async () => { await new Promise((resolve) => { server.close(resolve) }) })

const never = new AbortController().signal
const at = (more: Partial<SecureDialTarget> = {}): SecureDialTarget => ({ host: 'localhost', port, addresses: ['127.0.0.1'], ...more })
const dial = async (target: SecureDialTarget, options: SecureDialOptions = {}, computerRoots = store): Promise<{ authorized: boolean, text: string }> => {
  const dialed = await createDialTls({ computerRoots })(target, options, never)
  const { value } = await dialed.readable.getReader().read()
  await dialed.destroy('closed')
  return { authorized: dialed.authorized, text: new TextDecoder().decode(value) }
}
const UNKNOWN = { code: expect.stringMatching(/SELF_SIGNED|UNABLE_TO/) as unknown }

describe('a server that only this computer\'s own store vouches for', () => {
  it('is reached as a peer on the internet', async () => {
    expect(await dial(at({ computerRoots: true }))).toEqual({ authorized: true, text: 'hello' })
  })

  it('is refused anywhere else, and the store is not asked', async () => {
    const asked = { context: vi.fn(store.context), extra: vi.fn(store.extra) }
    await expect(dial(at(), {}, asked)).rejects.toMatchObject(UNKNOWN)
    expect(asked.context).not.toHaveBeenCalled()
    expect(asked.extra).not.toHaveBeenCalled()
  })

  it('is refused when the store adds nothing, or could not be read', async () => {
    await expect(dial(at({ computerRoots: true }), {}, EMPTY)).rejects.toMatchObject(UNKNOWN)
  })

  it('is refused under the name of another server', async () => {
    await expect(dial(at({ host: 'other.example', computerRoots: true }))).rejects.toMatchObject({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })
  })

  it('is refused by a call that names the authorities it trusts', async () => {
    await expect(dial(at({ computerRoots: true }), { ca: client.caCert })).rejects.toMatchObject(UNKNOWN)
  })

  it('is refused by a dial held to the runtime\'s own roots', async () => {
    await expect(dial(at({ computerRoots: true, runtimeRootsOnly: true }))).rejects.toMatchObject(UNKNOWN)
  })

  it('is reached with the client\'s own certificate, which the server is shown', async () => {
    expect(await dial(at({ computerRoots: true }), { cert: client.cert, key: client.key })).toEqual({ authorized: true, text: 'known client' })
    expect(await dial(at({ computerRoots: true }), { pfx: client.pfx, passphrase: client.passphrase })).toEqual({ authorized: true, text: 'known client' })
  })
})

describe('the same server through a carrier', () => {
  const through = async (target: SecureDialTarget): Promise<boolean> => {
    const provider = { connect: async () => await new Promise<ReturnType<typeof connect>>((resolve) => { const socket = connect(port, '127.0.0.1', () => { resolve(socket) }) }) }
    const dialed = await dialSecureThroughRoute({ provider } as unknown as Parameters<typeof dialSecureThroughRoute>[0], target, {}, never, 5_000, store)
    await dialed.destroy('closed')
    return dialed.authorized
  }

  it('is reached as a peer on the internet, and refused anywhere else', async () => {
    expect(await through({ host: 'localhost', port, computerRoots: true })).toBe(true)
    await expect(through({ host: 'localhost', port })).rejects.toMatchObject(UNKNOWN)
  })
})
