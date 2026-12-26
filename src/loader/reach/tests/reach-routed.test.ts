// nodeReachDial for a routed origin: the TLS connection to the granted host is carried by the origin's route, the name
// is passed to the route unresolved, and a route that cannot carry it fails the request instead of letting it go direct.

import dns from 'node:dns'
import { connect as netConnect } from 'node:net'
import { createServer as createHttpsServer } from 'node:https'
import type { Server as HttpsServer } from 'node:https'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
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
    const route = routeToServer(asked)
    const dial = nodeReachDial({ ca, routeProvider: () => route })
    // Nothing listens on port 9 here: a direct dial could not have answered.
    const request = new Request('https://localhost:9/x')

    const response = await dial(request, 'localhost', 9)

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('through the route')
    expect(asked).toEqual(['localhost:9'])
  })

  it('still refuses a certificate that does not name the host', async () => {
    const asked: string[] = []
    const route = routeToServer(asked)
    const dial = nodeReachDial({ ca, routeProvider: () => route })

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

    it('goes on while the app\'s own route stays, though the way is made anew for each request, and ends once that route changes', async () => {
      let own = routeToServer([])
      let ended = false
      const dial = nodeReachDial({ ca, routeProvider: () => own, integrationHost: () => true, integrationRoute: () => routeToServer([]) })
      const kept = await dial(new Request('https://localhost:9/x'), 'localhost', 9)
      expect(await kept.text()).toBe('through the route')
      const silent = nodeReachDial({ ca, routeProvider: () => own, integrationHost: () => true, integrationRoute: () => ({ connect: async (_host, _port, signal) => await new Promise<never>((_resolve, reject) => { signal.addEventListener('abort', () => { ended = true; reject(new Error('given up')) }) }) }) })
      const waiting = silent(new Request('https://localhost:9/x'), 'localhost', 9)
      setTimeout(() => { own = routeToServer([]) }, 50)
      await expect(waiting).rejects.toThrow(/way/)
      expect(ended, 'the opening of the way goes on').toBe(true)
    })

    it('is judged again once the body is read: a name found meanwhile is not carried', async () => {
      let found = false
      const asked: string[] = []
      const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(asked), foundName: () => found })
      const body = new ReadableStream<Uint8Array>({ pull (controller) { found = true; controller.enqueue(new Uint8Array(1)); controller.close() } }, { highWaterMark: 0 })
      await expect(dial(new Request('https://localhost:9/x', { method: 'POST', body, duplex: 'half' } as RequestInit), 'localhost', 9)).rejects.toMatchObject({ code: 'ENOTFOUND' })
      expect(asked).toEqual([])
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
      const route = routeToServer(asked)
      const dial = nodeReachDial({ ca, routeProvider: () => route, integrationHost: (host) => listed && onPath(host), integrationRoute: () => undefined })
      expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)
      expect(asked).toEqual(['localhost:9'])
      await expect(dial(new Request('https://shop.orv/x'), 'shop.orv', 443)).rejects.toThrow('no front carries it')
      listed = false
      await expect(dial(new Request('https://shop.orv/x'), 'shop.orv', 443)).rejects.not.toThrow('no front carries it')
    })
  })

  describe('a name that only another route may look up', () => {
    const refused = (host: string): boolean => host === 'shop.tunnelled'
    afterEach(() => { vi.restoreAllMocks() })

    it('fails as a name no resolver holds does, before the route is read or the name is looked up, for an app on no route', async () => {
      const lookups: string[] = []
      const original = dns.lookup
      vi.spyOn(dns, 'lookup').mockImplementation(((host: string, ...rest: unknown[]) => { lookups.push(host); return (original as (...args: unknown[]) => unknown)(host, ...rest) }) as typeof dns.lookup)
      const dial = nodeReachDial({ ca, foundName: refused })

      await expect(dial(new Request('https://shop.tunnelled/x'), 'shop.tunnelled', 443)).rejects.toMatchObject({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND shop.tunnelled' })
      expect(lookups, 'the name was looked up').toEqual([])
      // The spy sees a lookup when there is one to see.
      await expect(dial(new Request('https://localhost:9/x'), 'localhost', 9)).rejects.toThrow()
      expect(lookups).toEqual(['localhost'])
    })

    it('is carried by a route that is its carrier, by name, with nothing looked up here, and is not carried by a route that is not', async () => {
      const lookups: string[] = []
      const original = dns.lookup
      vi.spyOn(dns, 'lookup').mockImplementation(((host: string, ...rest: unknown[]) => { lookups.push(host); return (original as (...args: unknown[]) => unknown)(host, ...rest) }) as typeof dns.lookup)
      const asked: string[] = []
      let carrier = true
      const dial = nodeReachDial({ ca, routeProvider: () => routeToServer(asked), foundName: (host) => refused(host) && !carrier })

      // The certificate is for localhost, so TLS refuses the name once the route carried it; what matters is that the route was asked, by name.
      await expect(dial(new Request('https://shop.tunnelled/x'), 'shop.tunnelled', 443)).rejects.toThrow()
      expect(asked).toEqual(['shop.tunnelled:443'])
      carrier = false
      await expect(dial(new Request('https://shop.tunnelled/x'), 'shop.tunnelled', 443)).rejects.toMatchObject({ code: 'ENOTFOUND' })
      expect(asked, 'a route that is no carrier was asked').toEqual(['shop.tunnelled:443'])
      expect(lookups).toEqual([])
    })

    it('is refused before the integration path is asked about it, whichever the domain is on, in the same words', async () => {
      const opened: string[] = []
      const dial = nodeReachDial({ ca, foundName: refused, integrationHost: () => true, integrationRoute: () => ({ connect: async (host) => { opened.push(host); throw new Error('unused') } }) })
      await expect(dial(new Request('https://shop.tunnelled/x'), 'shop.tunnelled', 443)).rejects.toMatchObject({ code: 'ENOTFOUND' })
      expect(opened).toEqual([])
    })

    it('leaves every other name to the route or the network, and is asked for every request', async () => {
      let judged = 0
      const route = routeToServer([])
      const dial = nodeReachDial({ ca, routeProvider: () => route, foundName: (host) => { judged += 1; return refused(host) } })
      expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)
      expect((await dial(new Request('https://localhost:9/x'), 'localhost', 9)).status).toBe(200)
      // Each one before anything is read, and again where it is dialled.
      expect(judged).toBe(4)
    })
  })
})
