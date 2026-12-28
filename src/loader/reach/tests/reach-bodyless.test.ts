import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { Socket } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateTlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import { nodeReachDial } from '../reach.js'

// An answer the page gets no body from leaves no connection held: the socket is used again, or closed.

describe('nodeReachDial with an answer that has no body', () => {
  let server: Server
  let port: number
  let ca: string
  const sockets: Socket[] = []

  beforeAll(async () => {
    const fixture = generateTlsFixture()
    ca = fixture.caCert
    server = createServer({ key: fixture.leafKey, cert: fixture.leafCert }, (req, res) => {
      if (req.url === '/reset-content') { res.writeHead(205, { 'content-length': '64' }); res.write('partial'); return }
      if (req.url === '/odd') { res.writeHead(600, { 'content-length': '64' }); res.write('partial'); return }
      if (req.url === '/switch') { res.writeHead(101, { upgrade: 'websocket', connection: 'upgrade' }); res.end(); return }
      res.writeHead(Number(req.url?.slice(1)))
      res.end()
    })
    server.on('secureConnection', (socket) => { sockets.push(socket) })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    port = (server.address() as { port: number }).port
  })

  afterAll(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => resolve()) })
  })

  const get = async (path: string): Promise<Response> => await nodeReachDial({ ca })(new Request(`https://localhost:${String(port)}${path}`), 'localhost', port)
  const closed = async (socket: Socket | undefined): Promise<void> => { if (socket !== undefined && !socket.destroyed) await new Promise((resolve) => socket.once('close', resolve)) }

  it('uses the connection again after a 204 and a 304', async () => {
    const before = sockets.length
    for (const path of ['/204', '/304', '/204']) {
      expect((await get(path)).body).toBeNull()
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(sockets.length - before).toBe(1)
  })

  it('closes the connection of a 205 whose server sends a body', async () => {
    expect((await get('/reset-content')).body).toBeNull()
    await closed(sockets.at(-1))
  })

  it('fails a request answered by a protocol switch nobody asked for', async () => {
    await expect(get('/switch')).rejects.toThrow()
  }, 5000)

  it('refuses a status no response can carry, and closes its connection', async () => {
    await expect(get('/odd')).rejects.toThrow()
    await closed(sockets.at(-1))
  })
})
