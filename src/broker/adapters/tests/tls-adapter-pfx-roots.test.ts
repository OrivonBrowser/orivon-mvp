// A dial told to trust only the runtime's own roots refuses a server whose chain ends in a certificate the call's
// `pfx` brought, over real TLS (the runtime adds a bundle's certificates to what it trusts).

import { createServer } from 'node:tls'
import type { Server } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDialTls } from '../tls-adapter.js'
import type { SecureDialOptions } from '../../broker-contracts.js'
import { generateClientCertFixture, generateTlsFixture, pfxCarryingCa } from './tls-adapter.test-helpers.js'
import type { ClientCertFixture, TlsFixture } from './tls-adapter.test-helpers.js'

let fixture: TlsFixture
let client: ClientCertFixture
let server: Server
let port: number
let pfx: Uint8Array

beforeAll(async () => {
  fixture = generateTlsFixture()
  client = generateClientCertFixture()
  pfx = pfxCarryingCa(client, fixture.caCert)
  server = createServer({ cert: fixture.leafCert, key: fixture.leafKey }, (socket) => { socket.end() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as { port: number }).port
})

afterAll(async () => { await new Promise((resolve) => { server.close(resolve) }) })

const never = new AbortController().signal
const target = (runtimeRootsOnly: boolean): Parameters<ReturnType<typeof createDialTls>>[0] =>
  ({ host: 'localhost', port, addresses: ['127.0.0.1'], ...(runtimeRootsOnly ? { runtimeRootsOnly } : {}) })
const options = (): SecureDialOptions => ({ pfx, passphrase: client.passphrase })

describe('a certificate a bundle brings', () => {
  it('is trusted by an ordinary dial', async () => {
    const dialed = await createDialTls()(target(false), options(), never)
    expect(dialed.authorized).toBe(true)
    await dialed.destroy('closed')
  })

  it('does not stand in for the runtime\'s roots', async () => {
    await expect(createDialTls()(target(true), options(), never)).rejects.toMatchObject({ code: 'denied' })
  })

  it('a chain that ends in one of those roots passes', async () => {
    const dialed = await createDialTls({ roots: [fixture.caCert] })(target(true), options(), never)
    expect(dialed.authorized).toBe(true)
    await dialed.destroy('closed')
  })
})
