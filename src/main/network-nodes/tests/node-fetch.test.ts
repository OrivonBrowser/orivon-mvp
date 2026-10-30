import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createTlsServer } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { RouteEndpoint } from '../../../protocols/local-node/protocol.js'
import { createNodeFetch } from '../node-fetch.js'
import type { NodeFetchDeps } from '../node-fetch.js'

const HAS_OPENSSL = (() => { try { execFileSync('openssl', ['version'], { stdio: 'pipe' }); return true } catch { return false } })()
const URL_OF_NODE = 'https://explorer.test/api/blocks/tip/height'
const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => { while (cleanups.length > 0) await cleanups.pop()?.() })

/** An HTTPS server for `explorer.test` answering "850000", and the certificate to trust it by. */
async function explorer (): Promise<{ port: number, cert: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-node-fetch-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=explorer.test', '-addext', 'subjectAltName=DNS:explorer.test', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1'], { stdio: 'pipe' })
  const cert = readFileSync(join(dir, 'cert.pem'), 'utf8')
  const server = createTlsServer({ key: readFileSync(join(dir, 'key.pem'), 'utf8'), cert }, (socket) => {
    socket.once('data', () => { socket.end('HTTP/1.1 200 OK\r\nContent-Length: 6\r\nConnection: close\r\n\r\n850000') })
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  cleanups.push(async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) })
  return { port: (server.address() as AddressInfo).port, cert }
}

async function tunnel (port: number): Promise<Socks5Fixture> {
  const proxy = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { 'explorer.test:443': { host: '127.0.0.1', port } } })
  cleanups.push(proxy.close)
  return proxy
}

const answer = (label: string) => async (): Promise<Response> => new Response(label)
const unexpected = async (): Promise<Response> => { throw new Error('this session must not be used') }

interface Rig {
  deps: NodeFetchDeps
  readonly asked: string[]
  readonly state: { through: boolean, browser: boolean, endpoint: RouteEndpoint | Error, direct: boolean }
  moved: () => void
}

function rig (cert: string | undefined, proxy?: Socks5Fixture): Rig {
  const asked: string[] = []
  const listeners = new Set<() => void>()
  const state = { through: true, browser: true, endpoint: proxy === undefined ? new Error('no tunnel') : { host: proxy.host, port: proxy.port, userId: 'local-node:esplora', password: 'secret' } as RouteEndpoint | Error, direct: true }
  const deps: NodeFetchDeps = {
    settled: async () => {},
    throughTunnel: () => state.through,
    browserTunnelled: () => state.browser,
    endpoint: async (name) => { asked.push(name); if (state.endpoint instanceof Error) throw state.endpoint; return state.endpoint },
    onMoved: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    direct: () => state.direct ? answer('direct') : undefined,
    ordinary: answer('ordinary'),
    ...(cert === undefined ? {} : { tls: { ca: cert } })
  }
  return { deps, asked, state, moved: () => { for (const listener of [...listeners]) listener() } }
}

describe('the fetch of a node of the main process', () => {
  it.skipIf(!HAS_OPENSSL)('goes over the tunnel signed in as the node itself, asking for the endpoint by the node\'s name, when nodes run through the tunnel', async () => {
    const server = await explorer()
    const proxy = await tunnel(server.port)
    const made = rig(server.cert, proxy)
    made.deps = { ...made.deps, ordinary: unexpected, direct: () => unexpected }
    const response = await createNodeFetch('esplora', made.deps)(URL_OF_NODE)
    expect(await response.text()).toBe('850000')
    expect(made.asked).toEqual(['esplora'])
    expect(proxy.requests).toMatchObject([{ command: 'connect', destination: 'explorer.test', port: 443, addressType: 'domain', userId: 'local-node:esplora', password: 'secret' }])
  })

  it('has no way out but the tunnel while nodes run through it: a tunnel that cannot carry it ends the request', async () => {
    const made = rig(undefined)
    made.deps = { ...made.deps, ordinary: unexpected, direct: () => unexpected }
    // The HTTP client wraps what stopped the connection.
    await expect(createNodeFetch('esplora', made.deps)(URL_OF_NODE)).rejects.toMatchObject({ cause: { message: 'no tunnel' } })
  })

  it('uses the session that follows the system alone while the browser is on the tunnel and nodes are not, and never the tunnel\'s own session', async () => {
    const made = rig(undefined)
    made.state.through = false
    made.deps = { ...made.deps, ordinary: unexpected }
    expect(await (await createNodeFetch('esplora', made.deps)(URL_OF_NODE)).text()).toBe('direct')
    expect(made.asked).toEqual([])
    made.state.direct = false
    await expect(createNodeFetch('esplora', made.deps)(URL_OF_NODE)).rejects.toThrow('not asked')
  })

  it('uses the ordinary session when the browser is not on the tunnel', async () => {
    const made = rig(undefined)
    made.state.through = false
    made.state.browser = false
    made.deps = { ...made.deps, direct: () => unexpected }
    expect(await (await createNodeFetch('esplora', made.deps)(URL_OF_NODE)).text()).toBe('ordinary')
    expect(made.asked).toEqual([])
  })

  it('chooses how to leave only after the sessions settled, and fails the read when they cannot settle', async () => {
    const made = rig(undefined)
    made.state.through = false
    made.state.browser = false
    let settle: () => void = () => {}
    const events: string[] = []
    made.deps = { ...made.deps, settled: async () => { await new Promise<void>((resolve) => { settle = resolve }); events.push('settled') }, ordinary: async () => { events.push('ordinary'); return new Response('ordinary') } }
    const pending = createNodeFetch('esplora', made.deps)(URL_OF_NODE)
    await new Promise((resolve) => setImmediate(resolve))
    expect(events).toEqual([])
    settle()
    expect(await (await pending).text()).toBe('ordinary')
    expect(events).toEqual(['settled', 'ordinary'])
    made.deps = { ...made.deps, settled: async () => { throw new Error('the sessions are not settled') } }
    await expect(createNodeFetch('esplora', made.deps)(URL_OF_NODE)).rejects.toThrow('not settled')
  })

  it.skipIf(!HAS_OPENSSL)('asks the tunnel for its endpoint again after the endpoint moved', async () => {
    const server = await explorer()
    const first = await tunnel(server.port)
    const second = await tunnel(server.port)
    const made = rig(server.cert, first)
    const node = createNodeFetch('esplora', made.deps)
    await (await node(URL_OF_NODE)).text()
    made.state.endpoint = { host: second.host, port: second.port, userId: 'local-node:esplora', password: 'next' }
    made.moved()
    await (await node(URL_OF_NODE)).text()
    expect(first.requests).toHaveLength(1)
    expect(second.requests).toMatchObject([{ userId: 'local-node:esplora', password: 'next' }])
  })
})
