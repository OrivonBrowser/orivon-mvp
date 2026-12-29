// How what an integration opens leaves this computer: which callers the rule is for, what is asked of the system and when, how names are looked up, and what never goes to a proxy.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createTlsServer, getCACertificates, setDefaultCACertificates } from 'node:tls'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Datagram, LookupAddress, SecureConnectOptions } from '../../../contracts/index.js'
import { generateClientCertFixture, pfxCarryingCa } from '../../adapters/tests/tls-adapter.test-helpers.js'
import type { ClientCertFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import { closeAll, listening, startConnectProxy, startEcho } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { FailableSecureTcpSocket } from '../../broker-contracts.js'
import type { ConnectProxy } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import { APP, manifestWith, okListenedServer, okSecureSocket, okSocket, okUdpSocket } from '../../tests/index.test-helpers.js'
import type { NamesOverHttps } from '../way.js'
import { NODE, OTHER, PEER, echoes, failure, http, via, world } from './integration-ways.test-helpers.js'

afterEach(closeAll)

const HAS_OPENSSL = (() => { try { execFileSync('openssl', ['version'], { stdio: 'pipe' }); return true } catch { return false } })()
const v4 = (address: string): LookupAddress => ({ address, family: 'IPv4' })
/** DNS-over-HTTPS that knows `names`, and says what it was asked. */
function doh (names: Readonly<Record<string, readonly string[]>>): NamesOverHttps & { readonly looked: string[], readonly questions: Uint8Array[] } {
  const looked: string[] = []
  const questions: Uint8Array[] = []
  return {
    looked,
    questions,
    lookup: async (host) => { looked.push(host); return (names[host] ?? []).map(v4) },
    ask: async (question) => { questions.push(question); return new Uint8Array([0, 0, 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0]) }
  }
}
const lines = (proxy: ConnectProxy): string[] => proxy.seen.map(({ requestLine }) => requestLine)

/** A TLS server for `name` that says hello, and its certificate. */
async function secureServer (name: string): Promise<{ port: number, cert: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'integration-ways-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`, '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'), '-days', '1'], { stdio: 'pipe' })
  const [key, cert] = [readFileSync(join(dir, 'key.pem'), 'utf8'), readFileSync(join(dir, 'cert.pem'), 'utf8')]
  rmSync(dir, { recursive: true, force: true })
  return { port: await listening(createTlsServer({ key, cert }, (socket) => { socket.on('error', () => {}); socket.on('data', (chunk) => socket.write(chunk)) })), cert }
}

describe('who the rule is for', () => {
  it('is every integration, by the kind of its principal, and no app: an app is refused behind a proxy as before', async () => {
    const proxy = await startConnectProxy({})
    const w = await world(via(http(proxy.port)), { deps: { proxyConfigured: async () => true } })
    w.broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'], listen: { local: ['24000-24999'], network: ['24000-24999'] } }, udp: { bind: { network: ['6881-6889'] } }, https: { connect: ['*:443'] } } }))
    await w.broker.grant(APP, 'tcp.connect', ['*:*'])
    await w.broker.grant(APP, 'https.connect', ['*:443'])
    for (const scope of ['local', 'network'] as const) await w.broker.grant(APP, `tcp.listen.${scope}`, ['24000-24999'])
    await w.broker.grant(APP, 'udp.bind.network', ['6881-6889'])
    for (const attempt of [
      w.broker.net.connect(APP, { host: PEER, port: 4001 }),
      w.broker.net.connectSecure(APP, { host: 'a.test', port: 443 }),
      w.broker.net.lookup(APP, { hostname: 'a.test' }),
      w.broker.net.listen(APP, { port: 24_001, scope: 'network' }),
      w.broker.net.udpBind(APP, { port: 6_881 })
    ]) expect((await failure(attempt)).code).toBe('denied')
    expect(w.asked).toEqual([])
    expect(proxy.seen).toEqual([])
    for (const integration of [NODE, OTHER]) await failure(w.broker.net.connect(integration, { host: PEER, port: 4001 }))
    expect(proxy.seen).toHaveLength(2)
  })

  it('leaves an integration on a tunnel to that tunnel, with nothing asked of the system', async () => {
    const carried: string[] = []
    const w = await world({ kind: 'direct' }, { deps: { routeFor: () => ({ provider: { connect: async (host, port) => { carried.push(`${host}:${String(port)}`); throw new Error('the tunnel is a fixture') } } }) } })
    await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))
    expect(carried).toEqual([`${PEER}:4001`])
    expect(w.asked).toEqual([])
  })

  it('says which integration a connection is for, to the system and to the resolver', async () => {
    const said: Array<string | undefined> = []
    const w = await world((host, _port, asker) => { if (host !== PEER) said.push(asker); return { kind: 'direct' } }, { deps: { resolve: async (_host, asker) => { said.push(asker); return [PEER] }, resolveLookup: async (_host, asker) => { said.push(asker); return [v4(PEER)] } } })
    await w.broker.net.connect(NODE, { host: 'a.test', port: 4001 }).catch(() => {})
    await w.broker.net.lookup(OTHER, { hostname: 'b.test' })
    expect(new Set(said)).toEqual(new Set([NODE, OTHER]))
  })

  it('has an integration refused behind a proxy where the browser gives the broker no such rule', async () => {
    const w = await world({ kind: 'direct' }, { deps: { systemProxy: undefined, proxyConfigured: async () => true } as object })
    expect((await failure(w.broker.net.connect(NODE, { host: PEER, port: 4001 }))).code).toBe('denied')
  })
})

describe('a connection the system sends outside any proxy', () => {
  it('is dialled as it is with no proxy: every checked address at once, from the port that was named', async () => {
    const dial = vi.fn(async () => okSocket({ remoteAddress: PEER }))
    const w = await world({ kind: 'direct' }, { deps: { dial, resolve: async () => [PEER, '8.8.4.4'] } })
    await w.broker.net.connect(NODE, { host: 'peers.test', port: 4001, localPort: 40_001 })
    expect(dial.mock.calls).toEqual([[[PEER, '8.8.4.4'], 4001, expect.any(AbortSignal), 40_001]])
    expect(w.asked).toEqual(['peers.test:4001', `${PEER}:4001`, '8.8.4.4:4001'])
  })

  it('has no port of this computer to dial from when a proxy carries it', async () => {
    const proxy = await startConnectProxy({})
    const w = await world(via(http(proxy.port)))
    for (const connect of [w.broker.net.connect, w.broker.net.connectSecure]) {
      expect((await failure(connect(NODE, { host: PEER, port: 4001, localPort: 40_001 }))).code).toBe('denied')
    }
    expect(proxy.seen).toEqual([])
  })
})

describe('an address that is not a public one', () => {
  it('is refused where no grant names it, before the system hears of it', async () => {
    const w = await world({ kind: 'direct' })
    for (const host of ['10.0.0.1', '192.168.1.1', '169.254.169.254', 'fd00::1']) expect((await failure(w.broker.net.connect(NODE, { host, port: 443 }))).code).toBe('denied')
    expect(w.asked).toEqual([])
  })

  it('is never put to a proxy where a grant names it: what the proxy reaches there is on its own network', async () => {
    const proxy = await startConnectProxy({})
    const dial = vi.fn(async () => okSocket({ remoteAddress: '192.168.1.9' }))
    const behind = await world(via(http(proxy.port)), { deps: { dial } })
    expect((await failure(behind.broker.net.connect(NODE, { host: '192.168.1.9', port: 8545 }))).code).toBe('unreachable')
    expect(dial).not.toHaveBeenCalled()
    expect(proxy.seen).toEqual([])
    const outside = await world({ kind: 'direct' }, { deps: { dial } })
    await outside.broker.net.connect(NODE, { host: '192.168.1.9', port: 8545 })
    expect(dial).toHaveBeenCalledOnce()
  })

  it('is this computer itself, which is reached directly and never asked about', async () => {
    const proxy = await startConnectProxy({})
    const dial = vi.fn(async () => okSocket({ remoteAddress: '127.0.0.1' }))
    const w = await world(via(http(proxy.port)), { deps: { dial } })
    await w.broker.net.connect(NODE, { host: '127.0.0.1', port: 24_242 })
    await w.broker.net.connect(NODE, { host: 'localhost', port: 24_242 })
    expect(dial).toHaveBeenCalledTimes(2)
    expect(w.asked).toEqual([])
    expect(proxy.seen).toEqual([])
    // It stays when the proxy moves, since nothing of it left.
    const socket = await w.broker.net.connect(NODE, { host: '127.0.0.1', port: 24_242 })
    w.moved()
    await expect(Promise.race([socket.closed.then(() => 'closed', () => 'closed'), new Promise((resolve) => { setTimeout(resolve, 20, 'open') })])).resolves.toBe('open')
  })
})

describe('a name', () => {
  it('is looked up over DNS-over-HTTPS behind a proxy, and only the address is put to the proxy', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PEER}:443`]: echo.port } })
    const names = doh({ 'provider.test': [PEER] })
    const resolve = vi.fn(async () => ['9.9.9.9'])
    const w = await world(via(http(proxy.port)), { names, deps: { resolve } })
    await echoes(await w.broker.net.connect(NODE, { host: 'provider.test', port: 443 }))
    expect(names.looked).toEqual(['provider.test'])
    expect(lines(proxy)).toEqual([`CONNECT ${PEER}:443 HTTP/1.1`])
    expect(resolve, 'this computer\'s resolver is not asked').not.toHaveBeenCalled()
  })

  it('goes through the proxy the system names for it, though the system would send its address outside: a rule about the name is a rule about the name', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PEER}:443`]: echo.port } })
    const dial = vi.fn(async () => okSocket())
    const w = await world((host) => host === 'provider.test' ? via(http(proxy.port)) : { kind: 'direct' }, { names: doh({ 'provider.test': [PEER] }), deps: { dial } })
    await echoes(await w.broker.net.connect(NODE, { host: 'provider.test', port: 443 }))
    expect(dial).not.toHaveBeenCalled()
    expect(w.asked).toEqual(['provider.test:443'])
  })

  it('is asked of this computer\'s own resolver only where the system sends it outside any proxy, and its address is asked about again', async () => {
    const proxy = await startConnectProxy({})
    const names = doh({})
    const w = await world((host) => host === 'direct.test' ? { kind: 'direct' } : via(http(proxy.port)), { names, deps: { resolve: async () => [PEER], resolveLookup: async () => [v4(PEER)] } })
    expect(await w.broker.net.lookup(NODE, { hostname: 'direct.test' })).toEqual([v4(PEER)])
    await failure(w.broker.net.connect(NODE, { host: 'direct.test', port: 443 }))
    expect(names.looked).toEqual([])
    expect(lines(proxy)).toEqual([`CONNECT ${PEER}:443 HTTP/1.1`])
  })

  it('that the system is never asked about ends as one that does not resolve: which names those are is not said', async () => {
    const names = doh({})
    const resolve = vi.fn(async () => [PEER])
    const w = await world((host) => host === 'vitalik.eth' ? { kind: 'refused' } : via(http(1)), { names, deps: { resolve } })
    const served = await failure(w.broker.net.connect(NODE, { host: 'vitalik.eth', port: 443 }))
    const nobody = await failure(w.broker.net.connect(NODE, { host: 'nobody.test', port: 443 }))
    expect(served).toMatchObject({ code: 'unreachable' })
    expect({ code: served.code, message: served.message.replace('vitalik.eth', 'NAME'), platformCode: served.platformCode }).toEqual({ code: nobody.code, message: nobody.message.replace('nobody.test', 'NAME'), platformCode: nobody.platformCode })
    expect(names.looked).toEqual(['nobody.test'])
    expect(resolve).not.toHaveBeenCalled()
  })

  it('no grant could cover is not put to the system at all', async () => {
    const w = await world({ kind: 'direct' })
    await w.broker.grant(NODE, 'tcp.connect', ['one.test:443'])
    expect((await failure(w.broker.net.connect(NODE, { host: 'two.test', port: 443 }))).code).toBe('denied')
    expect(w.asked).toEqual([])
  })

  it('that DNS-over-HTTPS answers with a private address is refused whole, and nothing is put to the proxy', async () => {
    const proxy = await startConnectProxy({})
    const w = await world(via(http(proxy.port)), { names: doh({ 'rebind.test': [PEER, '192.168.1.1'], 'loop.test': ['127.0.0.1'] }) })
    for (const host of ['rebind.test', 'loop.test']) {
      expect(await failure(w.broker.net.connect(NODE, { host, port: 443 })), host).toMatchObject({ code: 'unreachable', message: `could not resolve ${host}`, platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
    }
    for (const hostname of ['loop.test', 'missing.test']) {
      expect(await failure(w.broker.net.lookup(NODE, { hostname })), hostname).toMatchObject({ code: 'unreachable', message: `could not resolve ${hostname}`, platformCode: 'net::ERR_NAME_NOT_RESOLVED' })
    }
    expect(proxy.seen).toEqual([])
  })
})

describe.skipIf(!HAS_OPENSSL)('a secure connection behind a proxy', () => {
  it('has its handshake in the broker, for the name that was asked, over an address the proxy is given', async () => {
    const server = await secureServer('api.test')
    const proxy = await startConnectProxy({ targets: { [`${PEER}:443`]: server.port } })
    const w = await world(via(http(proxy.port)), { names: doh({ 'api.test': [PEER] }) })
    const socket = await w.broker.net.connectSecure(NODE, { host: 'api.test', port: 443, ca: server.cert })
    expect(socket.authorized).toBe(true)
    expect(socket.remoteAddress).toBe(PEER)
    await echoes(socket)
    expect(lines(proxy)).toEqual([`CONNECT ${PEER}:443 HTTP/1.1`])
    // The proxy carried the handshake and nothing readable of what was said.
    expect(proxy.tunnelled.join('')).not.toContain('hello')
    w.moved()
    await expect(socket.closed).rejects.toBeDefined()
  })

  it('fails at a certificate for another name, however the proxy got there', async () => {
    const server = await secureServer('elsewhere.test')
    const proxy = await startConnectProxy({ targets: { [`${PEER}:443`]: server.port } })
    const w = await world(via(http(proxy.port)), { names: doh({ 'api.test': [PEER] }) })
    expect(await failure(w.broker.net.connectSecure(NODE, { host: 'api.test', port: 443, ca: server.cert }))).toMatchObject({ code: 'unreachable', platformCode: 'ERR_TLS_CERT_ALTNAME_INVALID' })
  })

  it('is dialled as it is with no proxy when the system sends it outside', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const w = await world({ kind: 'direct' }, { deps: { dialSecure, resolve: async () => [PEER] } })
    await w.broker.net.connectSecure(NODE, { host: 'api.test', port: 443 })
    expect(dialSecure.mock.calls).toEqual([[{ host: 'api.test', port: 443, addresses: [PEER], computerRoots: true }, {}, expect.any(AbortSignal)]])
  })
})

describe('datagrams while a proxy may apply', () => {
  const to = (data: Uint8Array, address: string, port: number): Datagram => ({ data, address, port, family: 'IPv4' })
  const QUESTION = new Uint8Array([5, 6, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 97, 0, 0, 16, 0, 1])

  it('are none: a DNS question its grant covers is asked over DNS-over-HTTPS, and everything else is refused with no socket bound', async () => {
    const bind = vi.fn(async () => okUdpSocket())
    const names = doh({})
    const w = await world(via(http(1)), { names, deps: { bind } })
    const socket = await w.broker.net.udpBind(NODE, { port: 0, scope: 'network' })
    expect(bind).not.toHaveBeenCalled()
    expect(await socket.send(to(QUESTION, PEER, 4001)), 'covered by the grant, and no question').toEqual({ sent: false, code: 'denied' })
    expect(await socket.send(to(QUESTION, '9.9.9.9', 53)), 'a resolver the grant does not name').toEqual({ sent: false, code: 'denied' })
    expect(await socket.send(to(QUESTION, 'resolver.test', 53)), 'a name is not looked up for a datagram').toEqual({ sent: false, code: 'denied' })
    expect(await socket.send(to(QUESTION, '1.1.1.1', 53))).toEqual({ sent: true })
    const { value } = await socket.readable.getReader().read()
    expect(value).toMatchObject({ address: '1.1.1.1', port: 53 })
    expect([...value?.data.subarray(0, 2) ?? []]).toEqual([5, 6])
    expect(names.questions).toEqual([QUESTION])
    expect(w.asked).toEqual([])
    await w.broker.revoke(NODE, (await w.broker.app.grants(NODE)).find(({ capability }) => capability === 'udp.send')?.id ?? '')
    expect(await socket.send(to(QUESTION, '1.1.1.1', 53)), 'the grant is read at each').toEqual({ sent: false, code: 'denied' })
    await socket.close()
  })

  it('hold no port of this computer: another integration may bind the one that is told', async () => {
    const w = await world(via(http(1)), { deps: { bind: async (ranges) => okUdpSocket({ localPort: ranges[0]?.lo ?? 0 }) } })
    const stand = await w.broker.net.udpBind(NODE, { port: 5_000, scope: 'network' })
    expect(stand.localPort).toBe(5_000)
    expect(w.broker.app.boundByOthersSync(OTHER).size).toBe(0)
    w.applies = false
    expect((await w.broker.net.udpBind(OTHER, { port: 5_000, scope: 'network' })).localPort).toBe(5_000)
  })

  it('leave a real socket when the system has no proxy, which ends when one appears', async () => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const w = await world({ kind: 'direct' }, { deps: { bind: async () => okUdpSocket({ send }), proxyConfigured: async () => false } })
    w.applies = false
    const socket = await w.broker.net.udpBind(NODE, { port: 0, scope: 'network' })
    expect(await socket.send(to(QUESTION, '1.1.1.1', 53))).toEqual({ sent: true })
    expect(send).toHaveBeenCalledOnce()
    w.moved()
    await expect(socket.closed).rejects.toBeDefined()
  })

  it('count a system that cannot tell as one with a proxy', async () => {
    const bind = vi.fn(async () => okUdpSocket())
    const w = await world({ kind: 'direct' }, { deps: { bind } })
    w.applies = async () => { throw new Error('no session') }
    await w.broker.net.udpBind(NODE, { port: 0, scope: 'network' })
    expect(bind).not.toHaveBeenCalled()
  })
})

describe('a listener while a proxy may apply', () => {
  it('is allowed on loopback, where a node serves its reads, and refused where the network could reach it', async () => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]?.lo ?? 0 }))
    const w = await world(via(http(1)), { deps: { listen } })
    const api = await w.broker.net.listen(NODE, { port: 24_242, scope: 'local' })
    expect((await failure(w.broker.net.listen(NODE, { port: 30_001, scope: 'network' }))).code).toBe('denied')
    expect(listen).toHaveBeenCalledOnce()
    w.applies = false
    const open = await w.broker.net.listen(NODE, { port: 30_001, scope: 'network' })
    w.moved()
    await expect(open.closed).rejects.toBeDefined()
    await expect(Promise.race([api.closed.then(() => 'closed', () => 'closed'), new Promise((resolve) => { setTimeout(resolve, 20, 'open') })])).resolves.toBe('open')
  })
})

describe('what an integration behind a proxy is not given: each would tell or use a way round it', () => {
  const FAMILIES = ['ipv4', 'ipv6', 'both'] as const

  it('is a socket of any IP version: a datagram socket is the stand-in, and a listener the network reaches is refused', async () => {
    const bind = vi.fn()
    const listen = vi.fn()
    const w = await world(via(http(1)), { deps: { bind, listen } })
    for (const family of FAMILIES) {
      for (const scope of ['local', 'network'] as const) {
        const socket = await w.broker.net.udpBind(NODE, { port: 0, scope, family })
        for (const address of [PEER, '2001:4860:4860::8888']) {
          expect(await socket.send({ data: new Uint8Array(20), address, port: 4001, family: 'IPv4' })).toEqual({ sent: false, code: 'denied' })
        }
        await socket.close()
      }
      expect((await failure(w.broker.net.listen(NODE, { port: 30_001, scope: 'network', family }))).code).toBe('denied')
    }
    expect(bind).not.toHaveBeenCalled()
    expect(listen).not.toHaveBeenCalled()
  })

  it('is a packet with its own lifetime: the question it carries is refused, and not asked over DNS-over-HTTPS', async () => {
    const ask = vi.fn(async () => undefined)
    const w = await world(via(http(1)), { names: { lookup: async () => [], ask } })
    const socket = await w.broker.net.udpBind(NODE, { port: 0, scope: 'network' })
    const question = { data: new Uint8Array(20), address: '1.1.1.1', port: 53, family: 'IPv4' as const }
    expect(await socket.send({ ...question, ttl: 3 })).toEqual({ sent: false, code: 'denied' })
    expect(ask).not.toHaveBeenCalled()
    expect(await socket.send(question)).toEqual({ sent: true })
  })

  it('is this computer\'s addresses, which it is told where the system has no proxy, and not where the system cannot tell', async () => {
    const interfaces = vi.fn(() => ({ eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, mac: 'a4:00:11:22:33:44', netmask: '255.255.255.0' }] }))
    const w = await world(via(http(1)), { deps: { interfaces } })
    expect(await w.broker.net.localAddresses(NODE)).toEqual([])
    w.applies = async () => { throw new Error('the system does not say') }
    expect(await w.broker.net.localAddresses(NODE)).toEqual([])
    expect(interfaces).not.toHaveBeenCalled()
    w.applies = false
    expect(await w.broker.net.localAddresses(NODE)).toEqual([{ address: '192.168.1.20', family: 'IPv4' }])
  })
})

describe('what is said of an integration', () => {
  it('is that it goes through the proxy, once, and nothing once the proxy moved', async () => {
    const echo = await startEcho()
    const proxy = await startConnectProxy({ targets: { [`${PEER}:4001`]: echo.port } })
    const w = await world(via(http(proxy.port)))
    await w.broker.net.connect(NODE, { host: PEER, port: 4001 })
    await w.broker.net.connect(NODE, { host: PEER, port: 4001 })
    expect(w.told).toEqual([[NODE, 'through']])
    w.moved()
    expect(w.told).toEqual([[NODE, 'through'], [NODE, undefined]])
  })
})

describe('a secure connection to a name the grant writes out', () => {
  const NAMED = 'api.provider.com'
  const elsewhere = ['*:443', 'other.provider.com:443', 'printer:443', 'nas.internal:443', 'nas.home.arpa:443', `${NAMED}:8443`]
  /** A world behind a proxy that knows no name and no address, `NODE` holding `patterns`; every name is one DNS-over-HTTPS would answer. */
  async function named (patterns: readonly string[], way?: Parameters<typeof world>[0], deps: object = {}, byName = false): Promise<{ proxy: ConnectProxy, names: ReturnType<typeof doh>, w: Awaited<ReturnType<typeof world>> }> {
    const proxy = await startConnectProxy({ byName })
    const names = doh(Object.fromEntries([NAMED, 'printer', 'nas.internal', 'nas.home.arpa'].map((name) => [name, [PEER]])))
    const w = await world(way ?? via(http(proxy.port)), { names, deps })
    await w.broker.grant(NODE, 'https.connect', patterns)
    return { proxy, names, w }
  }
  /** What the proxy was asked for once a connection to `host` was. */
  async function askedFor (patterns: readonly string[], opts: { host: string, port?: number, ca?: string, servername?: string, rejectUnauthorized?: boolean }): Promise<string[]> {
    const { proxy, w } = await named(patterns)
    await failure(w.broker.net.connectSecure(NODE, { port: 443, ...opts }))
    return lines(proxy)
  }

  it('is given to the proxy by that name, and looked up nowhere here', async () => {
    const { proxy, names, w } = await named(['*:443', `${NAMED}:443`], undefined, {}, true)
    await failure(w.broker.net.connectSecure(NODE, { host: NAMED, port: 443 }))
    expect(lines(proxy)).toEqual([`CONNECT ${NAMED}:443 HTTP/1.1`])
    expect(names.looked).toEqual([])
    expect(w.asked, 'the system is asked about the name alone').toEqual([`${NAMED}:443`])
  })

  it('is given by its address where only a wildcard, or a pattern for another host or port, covers it', async () => {
    expect(await askedFor(elsewhere, { host: NAMED })).toEqual([`CONNECT ${PEER}:443 HTTP/1.1`])
  })

  it('is given by its address where the handshake is not checked for that name against the roots of this browser', async () => {
    for (const loose of [{ rejectUnauthorized: false }, { ca: 'a root of its own' }, { servername: 'other.provider.com' }]) {
      const asked = await askedFor([`${NAMED}:443`], { host: NAMED, ...loose })
      expect(asked.filter((line) => line.includes(NAMED)), JSON.stringify(loose)).toEqual([])
    }
  })

  it('is given by its address where it is a single label or a name of a local network, though the grant writes it out', async () => {
    for (const host of ['printer', 'nas.internal', 'nas.home.arpa']) expect(await askedFor(elsewhere, { host }), host).toEqual([`CONNECT ${PEER}:443 HTTP/1.1`])
  })

  it('is put to nobody where the name is one the system is never asked about', async () => {
    const { proxy, names, w } = await named([`${NAMED}:443`], { kind: 'refused' })
    expect((await failure(w.broker.net.connectSecure(NODE, { host: NAMED, port: 443 }))).code).toBe('unreachable')
    expect([lines(proxy), names.looked]).toEqual([[], []])
  })

  it('is dialled over checked addresses, as any other, where the system sends the name outside any proxy', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const { w } = await named([`${NAMED}:443`], { kind: 'direct' }, { dialSecure, resolve: async () => [PEER] })
    await w.broker.net.connectSecure(NODE, { host: NAMED, port: 443 })
    expect(dialSecure.mock.calls).toEqual([[{ host: NAMED, port: 443, addresses: [PEER], computerRoots: true }, {}, expect.any(AbortSignal)]])
  })

  it('stays an app\'s to be refused, whatever its grant writes out', async () => {
    const { proxy, w } = await named([`${NAMED}:443`], undefined, { proxyConfigured: async () => true })
    w.broker.registerApp(APP, manifestWith({ net: { https: { connect: [`${NAMED}:443`] } } }))
    await w.broker.grant(APP, 'https.connect', [`${NAMED}:443`])
    expect((await failure(w.broker.net.connectSecure(APP, { host: NAMED, port: 443 }))).code).toBe('denied')
    expect(lines(proxy)).toEqual([])
  })

  describe.skipIf(!HAS_OPENSSL)('once the proxy opened it', () => {
    const roots = getCACertificates('default')
    let client: ClientCertFixture
    beforeAll(() => { client = generateClientCertFixture() })
    afterEach(() => { setDefaultCACertificates(roots) })
    /** `NODE`'s connection to `NAMED` through a proxy that takes it to a server whose certificate, from a root this browser trusts, is for `subject`. */
    async function carried (subject: string, options: Pick<SecureConnectOptions, 'pfx' | 'passphrase'> = {}, trusted = true): Promise<{ w: Awaited<ReturnType<typeof world>>, connecting: Promise<FailableSecureTcpSocket> }> {
      const server = await secureServer(subject)
      if (trusted) setDefaultCACertificates([server.cert])
      const given = options.pfx === undefined ? {} : { ...(options.passphrase === undefined ? {} : { passphrase: options.passphrase }), pfx: pfxCarryingCa(client, server.cert) }
      const proxy = await startConnectProxy({ byName: true, targets: { [`${NAMED}:443`]: server.port } })
      const w = await world(via(http(proxy.port)))
      await w.broker.grant(NODE, 'https.connect', ['*:443', `${NAMED}:443`])
      return { w, connecting: w.broker.net.connectSecure(NODE, { host: NAMED, port: 443, ...given }) }
    }

    it('holds a client certificate\'s bundle to the roots this browser trusts: what the bundle carries vouches for no server', async () => {
      expect((await (await carried(NAMED, client)).connecting).authorized).toBe(true)
      setDefaultCACertificates(roots)
      expect(await failure((await carried(NAMED, client, false)).connecting)).toMatchObject({ code: 'denied' })
    })

    it('ends at a certificate for another name', async () => {
      expect(await failure((await carried('elsewhere.com')).connecting)).toMatchObject({ code: 'unreachable', platformCode: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    })

    it('carries the connection, which ends when the grant no longer writes the name out or the proxy moves', async () => {
      const narrowed = await carried(NAMED)
      const first = await narrowed.connecting
      expect(first.authorized).toBe(true)
      await echoes(first)
      await narrowed.w.broker.grant(NODE, 'https.connect', ['*:443'])
      await expect(first.closed).rejects.toBeDefined()

      const moved = await carried(NAMED)
      const second = await moved.connecting
      moved.w.moved()
      await expect(second.closed).rejects.toBeDefined()
    })
  })
})
