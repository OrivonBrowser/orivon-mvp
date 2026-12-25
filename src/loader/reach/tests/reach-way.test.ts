import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { LookupFunction } from 'node:net'
import { connect } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateTlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { nodeReachDial } from '../reach.js'

// What a reach request is judged on still holds when it dials and while it runs, and it never lands on a port Orivon
// itself listens on.

describe('nodeReachDial, the way it goes', () => {
  let server: Server
  let port: number
  let ca: string
  let served = 0

  beforeAll(async () => {
    const fixture = generateTlsFixture()
    ca = fixture.caCert
    server = createServer({ key: fixture.leafKey, cert: fixture.leafCert }, (req, res) => {
      served += 1
      if (req.url === '/silent') return
      res.writeHead(200)
      res.write('first')
      if (req.url !== '/stream') res.end()
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    port = (server.address() as { port: number }).port
  })

  afterAll(async () => {
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => resolve()) })
  })

  const request = (path: string, init?: RequestInit): Request => new Request(`https://localhost:${String(port)}${path}`, init)
  const toLoopback: LookupFunction = (_name, options, callback) => {
    if (options.all === true) callback(null, [{ address: '127.0.0.1', family: 4 }])
    else callback(null, '127.0.0.1', 4)
  }
  const tunnel: RouteProvider = { connect: async (_host: string, to: number) => connect(to, '127.0.0.1') } as unknown as RouteProvider

  it('does not dial a port Orivon holds, by name or by what a name resolves to', async () => {
    const before = served
    const own = { ca, ownPort: (asked: number) => asked === port }
    await expect(nodeReachDial(own)(request('/'), 'localhost', port)).rejects.toThrow(/Orivon/)
    await expect(nodeReachDial(own)(request('/'), '127.0.0.1', port)).rejects.toThrow(/Orivon/)
    await expect(nodeReachDial({ ...own, lookup: toLoopback })(request('/'), 'app.example.com', port)).rejects.toThrow(/Orivon/)
    expect(served).toBe(before)
  })

  it('dials a loopback port Orivon does not hold', async () => {
    const response = await nodeReachDial({ ca, ownPort: () => false })(request('/'), 'localhost', port)
    expect(await response.text()).toBe('first')
  })

  it('asks again after the body is read, and dials nothing when refused', async () => {
    const before = served
    let sent = false
    const body = new ReadableStream<Uint8Array>({ pull (controller) { sent = true; controller.enqueue(new Uint8Array(1)); controller.close() } }, { highWaterMark: 0 })
    const upload = request('/', { method: 'POST', body, duplex: 'half' } as RequestInit)
    await expect(nodeReachDial({ ca })(upload, 'localhost', port, async () => {
      expect(sent).toBe(true)
      throw new Error('revoked meanwhile')
    })).rejects.toThrow('revoked meanwhile')
    expect(served).toBe(before)
  })

  it('gives up on a request body that stops coming', async () => {
    const body = new ReadableStream<Uint8Array>({ pull: async () => await new Promise<void>(() => {}) })
    const upload = request('/', { method: 'POST', body, duplex: 'half' } as RequestInit)
    await expect(nodeReachDial({ ca, idleTimeoutMs: 100 })(upload, 'localhost', port)).rejects.toThrow(/body/)
  }, 5000)

  it('ends a direct answer, and a request still waiting for one, once the app is put on a tunnel', async () => {
    let route: RouteProvider | undefined
    const dial = nodeReachDial({ ca, routeProvider: () => route })
    const streaming = await dial(request('/stream'), 'localhost', port)
    const waiting = dial(request('/silent'), 'localhost', port)
    setTimeout(() => { route = tunnel }, 50)
    await expect(waiting).rejects.toThrow(/way/)
    await expect(streaming.text()).rejects.toThrow()
  }, 5000)

  it('keeps a tunnelled answer when the tunnel is switched off', async () => {
    let route: RouteProvider | undefined = tunnel
    const response = await nodeReachDial({ ca, routeProvider: () => route })(request('/stream'), 'localhost', port)
    route = undefined
    await new Promise((resolve) => setTimeout(resolve, 400))
    const reader = response.body!.getReader()
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('first')
    await reader.cancel()
  }, 5000)
})
