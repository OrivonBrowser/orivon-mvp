// How a secure connection ends when the SERVER ends it: what `connectSecure`'s streams tell an app. The connection
// runs over a TCP socket the adapter opened itself (../tls-adapter.ts), so an end or a failure can be told by either.
import { afterEach, describe, expect, it } from 'vitest'
import { createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { TLSSocket, createSecureContext } from 'node:tls'
import type { DialedSecureSocket } from '../../broker-contracts.js'
import { createDialTls } from '../tls-adapter.js'
import { generateSelfSignedFixture } from './tls-adapter.test-helpers.js'

const closing: Array<() => void | Promise<void>> = []
afterEach(async () => { for (const close of closing.splice(0)) await close() })

const NEVER = new AbortController().signal

/** A server of raw connections: `serve` gets each one with the TLS layer on top, once its handshake is done. */
async function secureServer (serve: (raw: Socket, tls: TLSSocket) => void): Promise<number> {
  const { cert, key } = generateSelfSignedFixture()
  const secureContext = createSecureContext({ cert, key })
  const server: Server = createServer((raw) => {
    raw.on('error', () => {})
    const tls = new TLSSocket(raw, { isServer: true, secureContext })
    tls.on('error', () => {})
    tls.once('secure', () => { serve(raw, tls) })
    closing.push(() => { raw.destroy() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  closing.push(() => { server.close() })
  return (server.address() as AddressInfo).port
}

async function dial (port: number): Promise<DialedSecureSocket> {
  const dialed = await createDialTls()({ host: '127.0.0.1', port }, { rejectUnauthorized: false }, NEVER)
  closing.push(async () => { await dialed.destroy('aborted') })
  return dialed
}

/** Everything read, and how it ended: 'done', or the failure's errno. */
async function readAll (dialed: DialedSecureSocket): Promise<{ bytes: number, end: string }> {
  const reader = dialed.readable.getReader()
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return { bytes, end: 'done' }
      bytes += value.byteLength
    }
  } catch (error) {
    const { code, platformCode } = error as { code?: string, platformCode?: string }
    return { bytes, end: String(platformCode ?? code) }
  }
}

describe('a secure connection the server ends', () => {
  it('delivers all that was sent and then ends, for an orderly close', async () => {
    const port = await secureServer((_raw, tls) => { tls.end(Buffer.alloc(4 * 1024 * 1024, 7)) })
    expect(await readAll(await dial(port))).toEqual({ bytes: 4 * 1024 * 1024, end: 'done' })
  })

  it('fails the read for a reset, and never reads as an orderly end', async () => {
    const port = await secureServer((raw, tls) => { tls.write('hello', () => { setTimeout(() => { raw.resetAndDestroy() }, 50) }) })
    expect(await readAll(await dial(port))).toEqual({ bytes: 5, end: 'ECONNRESET' })
  })

  it('fails a write under way when the server resets', async () => {
    const port = await secureServer((raw) => { setTimeout(() => { raw.resetAndDestroy() }, 50) })
    const dialed = await dial(port)
    const writer = dialed.writable.getWriter()
    writer.closed.catch(() => {})
    await expect(writer.write(new Uint8Array(32 * 1024 * 1024))).rejects.toBeDefined()
  })

  it('reports a server that does not answer, and one that does not speak TLS, by the system\'s and the TLS layer\'s code', async () => {
    const closed = createServer()
    await new Promise<void>((resolve) => { closed.listen(0, '127.0.0.1', resolve) })
    const { port } = closed.address() as AddressInfo
    await new Promise((resolve) => { closed.close(resolve) })
    await expect(dial(port)).rejects.toMatchObject({ code: 'ECONNREFUSED' })

    const plain = createServer((raw) => { raw.on('error', () => {}); raw.end('HTTP/1.1 400 Bad Request\r\n\r\n') })
    await new Promise<void>((resolve) => { plain.listen(0, '127.0.0.1', resolve) })
    closing.push(() => { plain.close() })
    await expect(dial((plain.address() as AddressInfo).port)).rejects.toMatchObject({ code: expect.stringMatching(/^ERR_SSL_/) })
  })
})
