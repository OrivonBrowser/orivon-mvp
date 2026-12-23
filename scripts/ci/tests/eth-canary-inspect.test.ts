import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { connect } from 'node:tls'
import { describe, expect, it } from 'vitest'
import { clientHello } from '../eth-canary-inspect.mjs'

/** The first bytes a real TLS client sends. */
async function helloOf (options: { servername?: string, ALPNProtocols?: string[] }): Promise<Buffer> {
  return await new Promise((resolve) => {
    const server = createServer((socket) => {
      socket.once('data', (chunk) => { socket.destroy(); server.close(); resolve(chunk) })
    })
    server.listen(0, '127.0.0.1', () => {
      connect({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, rejectUnauthorized: false, ...options }).on('error', () => {})
    })
  })
}

describe('the inspecting proxy\'s reading of a ClientHello', () => {
  it('reads the name and the protocols a client asks for', async () => {
    const bytes = await helloOf({ servername: 'a.example', ALPNProtocols: ['h2', 'http/1.1'] })
    expect(clientHello(bytes)).toEqual({ name: 'a.example', protocols: ['h2', 'http/1.1'] })
    expect(clientHello(bytes.subarray(0, 20))).toBe('more')
  })

  it('takes a hello with no name, and leaves what is not TLS alone', async () => {
    expect(clientHello(await helloOf({}))).toEqual({ name: undefined, protocols: [] })
    expect(clientHello(Buffer.from('\x13/multistream/1.0.0\n'))).toBeUndefined()
  })
})
