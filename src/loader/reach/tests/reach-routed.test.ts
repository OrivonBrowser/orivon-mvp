// nodeReachDial for a routed origin: the TLS connection to the granted host is carried by the origin's route, the name
// is passed to the route unresolved, and a route that cannot carry it fails the request instead of letting it go direct.

import { connect as netConnect } from 'node:net'
import { createServer as createHttpsServer } from 'node:https'
import type { Server as HttpsServer } from 'node:https'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { generateTlsFixture } from '../../../broker/adapters/tests/tls-adapter.test-helpers.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import { nodeReachDial } from '../reach.js'

describe('nodeReachDial over a route', () => {
  let server: HttpsServer
  let port: number
  let ca: string
  let connections = 0

  beforeAll(async () => {
    const fixture = generateTlsFixture()
    ca = fixture.caCert
    server = createHttpsServer({ key: fixture.leafKey, cert: fixture.leafCert }, (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/plain' })
      res.end('through the route')
    })
    server.on('connection', () => { connections++ })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('server did not report a port')
    port = address.port
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  })

  /** A route that knows the name `granted.test` only: it reaches the real server, whatever port the app wrote. */
  const routeToServer = (asked: string[]): RouteProvider => ({
    connect: async (host, requestedPort) => {
      asked.push(`${host}:${String(requestedPort)}`)
      return await new Promise((resolve, reject) => {
        const socket = netConnect({ host: '127.0.0.1', port })
        socket.once('connect', () => { socket.pause(); resolve(socket) })
        socket.once('error', reject)
      })
    }
  })

  it('opens the connection through the route with the name as the app wrote it, and verifies the certificate against that name', async () => {
    const asked: string[] = []
    const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(asked) })
    // Nothing listens on port 9 here: a direct dial could not have answered.
    const request = new Request('https://localhost:9/x')

    const response = await dial(request, 'localhost', 9)

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('through the route')
    expect(asked).toEqual(['localhost:9'])
  })

  it('still refuses a certificate that does not name the host', async () => {
    const asked: string[] = []
    const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(asked) })

    await expect(dial(new Request('https://wrong-name.test/x'), 'wrong-name.test', 443)).rejects.toThrow()
    expect(asked).toEqual(['wrong-name.test:443'])
  })

  it('fails when the route cannot carry it, and goes nowhere else', async () => {
    const before = connections
    const dial = nodeReachDial({ ca, routeProvider: () => ({ connect: async () => { throw new Error('no proxy') } }) })

    await expect(dial(new Request(`https://localhost:${String(port)}/x`), 'localhost', port)).rejects.toThrow()
    expect(connections).toBe(before)
  })

  it('reads the route for every request, so an app switched off dials directly again', async () => {
    let provider: RouteProvider | undefined = routeToServer([])
    const dial = nodeReachDial({ ca, routeProvider: () => provider })
    expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)

    provider = undefined
    expect((await dial(new Request(`https://localhost:${String(port)}/x`), 'localhost', port)).status).toBe(200)
  })

  describe('a host held back', () => {
    const held = (host: string): boolean => host === 'x.pending' || host.endsWith('.pending')

    it('fails before the route is asked or a name is looked up, in a routed reach and in a direct one', async () => {
      const before = connections
      const asked: string[] = []
      const routed = nodeReachDial({ ca, routeProvider: () => routeToServer(asked), held })
      await expect(routed(new Request('https://x.pending/a'), 'x.pending', 443)).rejects.toThrow('looked up by no one')
      expect(asked).toEqual([])

      // A direct dial would end in a lookup failure of the name, which is not this error.
      const direct = nodeReachDial({ ca, held })
      await expect(direct(new Request('https://x.pending/a'), 'x.pending', 443)).rejects.toThrow('looked up by no one')
      expect(connections).toBe(before)
    })

    it('still dials a host that is not held, the route or the network carrying it', async () => {
      const asked: string[] = []
      const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(asked), held })
      expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)
      expect(asked).toEqual(['localhost:9'])

      const direct = nodeReachDial({ ca, held })
      expect((await direct(new Request(`https://localhost:${String(port)}/x`), 'localhost', port)).status).toBe(200)
    })

    it('reads the answer for every request, so a name released is dialled again', async () => {
      let holding = true
      const dial = nodeReachDial({ ca, routeProvider: () => routeToServer([]), held: () => holding })
      await expect(dial(new Request('https://localhost:9/x'), 'localhost', 9)).rejects.toThrow('looked up by no one')
      holding = false
      expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)
    })
  })
  describe('a host on the integration path', () => {
    const onPath = (host: string): boolean => host === 'shop.orv'

    it('is opened by the way main gave for it, with the name as the app wrote it, and never by the app\'s own route or a lookup', async () => {
      const through: string[] = []
      const own: string[] = []
      const integrationRoute = (): RouteProvider => ({
        connect: async (host, requestedPort) => {
          through.push(`${host}:${String(requestedPort)}`)
          return await routeToServer([]).connect(host, requestedPort, new AbortController().signal)
        }
      })
      const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(own), integrationHost: onPath, integrationRoute })
      // The certificate is for localhost, so the name `shop.orv` is refused by TLS after it was carried.
      await expect(dial(new Request('https://shop.orv/x'), 'shop.orv', 443)).rejects.toThrow()
      expect(through).toEqual(['shop.orv:443'])
      expect(own).toEqual([])
    })

    it('fails before anything is read, resolved or carried while main has given no way, in a routed reach and in a direct one', async () => {
      const before = connections
      const asked: string[] = []
      for (const dial of [
        nodeReachDial({ ca, routeProvider: () => routeToServer(asked), integrationHost: onPath }),
        nodeReachDial({ ca, integrationHost: onPath, integrationRoute: () => undefined })
      ]) {
        await expect(dial(new Request('https://shop.orv/a'), 'shop.orv', 443)).rejects.toThrow('no front carries it')
      }
      expect(asked).toEqual([])
      expect(connections).toBe(before)
    })

    it('leaves every other host to the app\'s own route or the network, and reads the table for every request', async () => {
      let listed = true
      const asked: string[] = []
      const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(asked), integrationHost: (host) => listed && onPath(host), integrationRoute: () => undefined })
      expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)
      expect(asked).toEqual(['localhost:9'])
      await expect(dial(new Request('https://shop.orv/x'), 'shop.orv', 443)).rejects.toThrow('no front carries it')
      listed = false
      await expect(dial(new Request('https://shop.orv/x'), 'shop.orv', 443)).rejects.not.toThrow('no front carries it')
    })
  })
})
