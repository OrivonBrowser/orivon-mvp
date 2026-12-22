import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { createServer as createTlsServer } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateTlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import { certifiesName } from '../name-certificate.js'

const servers: Server[] = []
const listen = async (server: Server): Promise<number> => {
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

describe('certifiesName', () => {
  let tlsPort = 0
  let plainPort = 0

  beforeAll(async () => {
    const { leafCert, leafKey } = generateTlsFixture('svc.example')
    tlsPort = await listen(createTlsServer({ cert: leafCert, key: leafKey }, (socket) => { socket.on('error', () => {}) }))
    plainPort = await listen(createServer((socket) => { socket.end('hello') }))
  })
  afterAll(() => { for (const server of servers) server.close() })

  it('is true for the name the certificate is for, whoever signed it, and false for another name', async () => {
    expect(await certifiesName('127.0.0.1', 'svc.example', { port: tlsPort })).toBe(true)
    expect(await certifiesName('127.0.0.1', 'delegated.example', { port: tlsPort })).toBe(false)
  })

  it('cannot tell where no TLS handshake is had', async () => {
    expect(await certifiesName('127.0.0.1', 'svc.example', { port: plainPort })).toBeUndefined()
  })
})
