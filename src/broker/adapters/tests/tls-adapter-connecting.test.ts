// A secure dial whose TCP connection is still being made. A file of its own: what it guards against is no failed check
// but the end of the process, and with it of every test beside it.
import { afterEach, expect, it } from 'vitest'
import { connect } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { createServer } from 'node:tls'
import type { Server } from 'node:tls'
import { dialOneSecure } from '../tls-adapter.js'
import { generateTlsFixture } from './tls-adapter.test-helpers.js'

const closing: Array<() => void> = []
afterEach(() => { for (const close of closing.splice(0)) close() })

async function secureServer (): Promise<{ port: number, ca: string }> {
  const { leafKey, leafCert, caCert } = generateTlsFixture()
  const server: Server = createServer({ key: leafKey, cert: leafCert }, (socket) => { socket.on('error', () => {}) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  closing.push(() => { server.close() })
  return { port: (server.address() as AddressInfo).port, ca: caCert }
}

/** A socket on its way to a name with two addresses, where only the second has a server. */
function toTwoAddresses (port: number): Socket {
  const socket = connect({
    host: 'localhost',
    port,
    autoSelectFamily: true,
    lookup: (_host, _options, answer) => { (answer as unknown as (error: null, all: unknown) => void)(null, [{ address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 }]) }
  })
  closing.push(() => { socket.destroy() })
  return socket
}

it('connects to the second address of a name when the first refuses', async () => {
  const { port, ca } = await secureServer()
  const dialed = await dialOneSecure({ socket: toTwoAddresses(port), servername: 'localhost', ca }, new AbortController().signal)
  expect(dialed).toMatchObject({ authorized: true, remoteAddress: '127.0.0.1' })
  await dialed.destroy('aborted')
})

it('ends the socket when it is abandoned before it is connected', async () => {
  const { port, ca } = await secureServer()
  const raw = toTwoAddresses(port)
  const abandon = new AbortController()
  const dialing = dialOneSecure({ socket: raw, servername: 'localhost', ca }, abandon.signal)
  abandon.abort()
  await expect(dialing).rejects.toMatchObject({ code: 'revoked' })
  expect(raw.destroyed).toBe(true)
})
