// Releasing a connectSecure socket on a revoked or aborted grant. A TLS socket's handle is the TLS layer, not the TCP
// one, so Node's `resetAndDestroy()` throws on it (`ERR_INVALID_HANDLE_TYPE`): the release must still end the socket.

import { createServer } from 'node:tls'
import type { Server, TLSSocket } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDialTls } from '../tls-adapter.js'
import { generateTlsFixture } from './tls-adapter.test-helpers.js'

describe('releasing a dialled TLS socket on a revoked or aborted grant', () => {
  let server: Server
  let port: number
  let fixtureCa: string
  const accepted: TLSSocket[] = []

  beforeAll(async () => {
    const fixture = generateTlsFixture()
    fixtureCa = fixture.caCert
    server = createServer({ key: fixture.leafKey, cert: fixture.leafCert }, (socket) => {
      socket.on('error', () => {})
      accepted.push(socket)
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('server did not report a port')
    port = address.port
  })

  afterAll(async () => {
    for (const socket of accepted) socket.destroy()
    await new Promise<void>((resolve) => { server.close(() => resolve()) })
  })

  it.each(['revoked', 'aborted'] as const)("destroy('%s') ends the connection and does not throw", async (reason) => {
    const dialed = await createDialTls({ ca: fixtureCa })({ host: 'localhost', port }, {}, new AbortController().signal)
    const reader = dialed.readable.getReader()

    await expect(dialed.destroy(reason)).resolves.toBeUndefined()

    await expect(reader.read().then((result) => result.done)).resolves.toBe(true)
  })
})
