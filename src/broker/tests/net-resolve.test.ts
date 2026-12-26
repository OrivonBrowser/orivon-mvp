// orivon.net.resolve assembled by createBroker: the granted set bounds what is asked, and each question leaves by one
// way only: DNS over HTTPS or the system's servers for an app with no route, DNS over HTTPS through the route for one
// that has one, and nothing at all where neither may be used.

import { createServer as createHttpsServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Grant, Manifest } from '../../contracts/index.js'
import { generateTlsFixture } from '../adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../adapters/tests/tls-adapter.test-helpers.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import type { DnsResolveOptions, DnsWhere } from '../dns/options.js'
import { reply, startDnsServer, wire } from '../dns/tests/dns-server.test-helpers.js'
import type { DnsFixture, Zone } from '../dns/tests/dns-server.test-helpers.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { createBroker } from '../index.js'
import type { Route } from '../route/provider.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { connectLocal } from './net-route.test-helpers.js'

const PROVIDER = 'https://dns.quad9.net/dns-query'
const DOH: DnsWhere = { kind: 'doh', url: PROVIDER }
const SYSTEM: DnsWhere = { kind: 'system' }
const MX = [0, 10, ...wire('mx.example.net')]

/** One HTTPS or SVCB record: priority 1, the root as target, one parameter. */
const svcb = (key: number, value: number[]): number[] => [0, 1, 0, 0, key, 0, value.length, ...value]

const zone: Zone = (name, type) => {
  if (name === 'gone.example.net') return { rcode: 3 }
  if (name === 'broken.example.net') return { rcode: 2 }
  if (name === 'slow.example.net') return { silent: true }
  if (name === 'inside.example.net') return { records: [{ type: 1, data: [192, 168, 1, 1] }] }
  if (name === 'split.example.net') return { records: [{ type: 1, data: [10, 0, 0, 5] }, { type: 1, data: [93, 184, 216, 34] }] }
  if (name === 'alias.example.net') return { records: [{ type: 5, data: wire('inside.example.net') }, { type: 28, data: [0xfd, ...Array.from({ length: 15 }, () => 1)] }] }
  if (name === 'www.example.net') return { records: [{ type: 5, data: wire('edge.example.org') }, { type: 1, data: [93, 184, 216, 34], name: 'edge.example.org' }, { type: 16, data: [1, 65], name: 'unrelated.example.org' }] }
  if (name === 'printer.example.net') return { records: [{ type: 5, data: wire('5.1.168.192.in-addr.arpa') }, { type: 12, data: wire('printer.example.com'), name: '5.1.168.192.in-addr.arpa' }] }
  if (name === 'office.example.net') return { records: [{ type: 5, data: wire('nas.internal') }, { type: 16, data: [1, 65], name: 'nas.internal' }] }
  if (name === '34.216.184.93.in-addr.arpa') return { records: [{ type: 5, data: wire('34.0/26.216.184.93.in-addr.arpa') }, { type: 12, data: wire('host.example.com'), name: '34.0/26.216.184.93.in-addr.arpa' }] }
  if (name === 'hints.example.net') return { records: [{ type: 65, data: svcb(4, [10, 0, 0, 5]) }, { type: 65, data: svcb(4, [93, 184, 216, 34]) }, { type: 65, data: svcb(6, [0xfd, ...Array.from({ length: 15 }, () => 1)]) }, { type: 65, data: [0, 1] }] }
  if (name === 'inner.example.net' && type === 65) return { records: [{ type: 65, data: svcb(4, [192, 168, 1, 9]) }] }
  if (type === 15) return { records: [{ type: 15, data: MX }] }
  return { records: [] }
}

let fixture: DnsFixture
beforeAll(async () => { fixture = await startDnsServer(zone) })
afterAll(async () => { await fixture.close() })

interface Setup {
  readonly broker: Broker
  readonly post: ReturnType<typeof vi.fn<DnsResolveOptions['post']>>
  readonly grant: Grant
}

async function setup (where: DnsWhere, overrides: Partial<CreateBrokerOptions> = {}, patterns: string[] = ['*:*'], dns: Partial<DnsResolveOptions> = {}): Promise<Setup> {
  const post = vi.fn<DnsResolveOptions['post']>(async (_url, query) => reply(query, zone('mail.example.net', 15)))
  const broker = createBroker(baseDeps({
    dns: { where: () => where, post, systemServers: () => [fixture.server], servesName: (name) => name.endsWith('.eth') || name.endsWith('.tunnelled'), ...dns },
    ...overrides
  }))
  const manifest: Manifest = manifestWith({ net: { tcp: { connect: patterns } } })
  broker.registerApp(APP, manifest)
  const grant = await broker.grant(APP, 'tcp.connect', patterns)
  return { broker, post, grant }
}

const askedSince = (mark: number): string[] => fixture.asked.slice(mark)

describe('a tunnel that comes on while the question waits', () => {
  it.each([['a chosen provider', DOH], ['the system\'s servers', SYSTEM]] as const)('asks %s nothing', async (_name, where) => {
    let on = false
    const { broker, post } = await setup(where, { routeFor: () => on ? { provider: { connect: async () => { throw new Error('unused') } } } : undefined, proxyConfigured: async () => { on = true; return false } })
    const mark = fixture.asked.length
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'revoked' })
    expect(post).not.toHaveBeenCalled()
    expect(askedSince(mark)).toEqual([])
  })
})

describe('who may ask', () => {
  it('denies an app with no network grant, and a name its grant does not cover, asking nothing', async () => {
    const bare = createBroker(baseDeps())
    bare.registerApp(APP, manifestWith({}))
    await expect(bare.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'denied' })
    const { broker, post } = await setup(DOH, {}, ['mail.example.net:25'])
    const mark = fixture.asked.length
    await expect(broker.net.resolve(APP, { hostname: 'other.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'denied' })
    expect(post).not.toHaveBeenCalled()
    expect(askedSince(mark)).toEqual([])
  })

  it('says invalid for what cannot be asked, and ENOTFOUND for what is never asked', async () => {
    const { broker, post } = await setup(DOH)
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 255 })).rejects.toMatchObject({ code: 'invalid' })
    await expect(broker.net.resolve(APP, { hostname: '10.0.0.1', type: 'A' })).rejects.toMatchObject({ code: 'invalid' })
    for (const hostname of ['printer.local', 'vitalik.eth', 'abc.tunnelled']) {
      await expect(broker.net.resolve(APP, { hostname, type: 'A' })).rejects.toMatchObject({ code: 'unreachable', platformCode: 'ENOTFOUND' })
    }
    expect(post).not.toHaveBeenCalled()
  })
})

describe('what comes back', () => {
  it('answers the records from the system\'s servers, and an empty list for none', async () => {
    const { broker } = await setup(SYSTEM)
    const records = await broker.net.resolve(APP, { hostname: 'Mail.Example.net.', type: 'MX' })
    expect(records).toEqual([{ name: 'mail.example.net', type: 15, ttl: 300, data: Uint8Array.from(MX) }])
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'CAA' })).resolves.toEqual([])
  })

  it.each([['gone.example.net', 'ENOTFOUND'], ['broken.example.net', 'ESERVFAIL']])('rejects %s with %s', async (hostname, platformCode) => {
    const { broker } = await setup(SYSTEM)
    await expect(broker.net.resolve(APP, { hostname, type: 'MX' })).rejects.toMatchObject({ code: 'unreachable', platformCode })
  })

  it('leaves out an address that is not public, and answers as for a missing name when that leaves nothing', async () => {
    const { broker } = await setup(SYSTEM)
    const split = await broker.net.resolve(APP, { hostname: 'split.example.net', type: 'A' })
    expect(split.map((record) => Array.from(record.data))).toEqual([[93, 184, 216, 34]])
    for (const [hostname, type] of [['inside.example.net', 'A'], ['alias.example.net', 'AAAA']] as const) {
      const error = await rejection(broker.net.resolve(APP, { hostname, type }))
      expect([error.code, error.platformCode]).toEqual(['unreachable', 'ENOTFOUND'])
    }
  })

  it('follows an alias to a public name, keeping only the records on the way to it', async () => {
    const { broker } = await setup(SYSTEM)
    const records = await broker.net.resolve(APP, { hostname: 'www.example.net', type: 'A' })
    expect(records.map((record) => record.name)).toEqual(['www.example.net', 'edge.example.org'])
  })

  it('answers an alias into a private reverse name or a local name as a name that does not exist', async () => {
    const { broker } = await setup(SYSTEM)
    for (const [hostname, type] of [['printer.example.net', 'PTR'], ['office.example.net', 'TXT']] as const) {
      await expect(broker.net.resolve(APP, { hostname, type })).rejects.toMatchObject({ code: 'unreachable', platformCode: 'ENOTFOUND', message: 'the question got no answer' })
    }
  })

  it('follows a public reverse name handed to a smaller zone under its own', async () => {
    const { broker } = await setup(SYSTEM)
    await expect(broker.net.resolve(APP, { hostname: '34.216.184.93.in-addr.arpa', type: 'PTR' })).resolves.toHaveLength(2)
  })

  it('leaves out an HTTPS record whose address hints are not public or cannot be read', async () => {
    const { broker } = await setup(SYSTEM)
    const records = await broker.net.resolve(APP, { hostname: 'hints.example.net', type: 'HTTPS' })
    expect(records.map((record) => Array.from(record.data))).toEqual([svcb(4, [93, 184, 216, 34])])
    await expect(broker.net.resolve(APP, { hostname: 'inner.example.net', type: 'HTTPS' })).rejects.toMatchObject({ code: 'unreachable', platformCode: 'ENOTFOUND' })
  })

  it('says EBADRESP for an answer it cannot read', async () => {
    const { broker } = await setup(DOH, {}, ['*:*'], { post: async () => new Uint8Array([1, 2, 3]) })
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'unreachable', platformCode: 'EBADRESP' })
  })

  it('asks a question already on its way only once, and again afterwards', async () => {
    const { broker, post } = await setup(DOH)
    const both = [1, 2].map(async () => await broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' }))
    await Promise.all(both)
    expect(post).toHaveBeenCalledTimes(1)
    await broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })
    expect(post).toHaveBeenCalledTimes(2)
  })
})

describe('abandoning', () => {
  const hanging = (stops: AbortSignal[]): DnsResolveOptions['post'] => async (_url, _query, signal) => {
    stops.push(signal)
    return await new Promise(() => {})
  }

  it('rejects closed when the signal fires, and keeps the question for who still waits for it', async () => {
    const stops: AbortSignal[] = []
    const { broker } = await setup(DOH, {}, ['*:*'], { post: hanging(stops) })
    const first = new AbortController()
    const second = new AbortController()
    const one = broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX', signal: first.signal })
    const two = broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX', signal: second.signal })
    await vi.waitFor(() => { expect(stops).toHaveLength(1) })
    first.abort()
    await expect(one).rejects.toMatchObject({ code: 'closed' })
    expect(stops[0]?.aborted).toBe(false)
    second.abort()
    await expect(two).rejects.toMatchObject({ code: 'closed' })
    expect(stops[0]?.aborted).toBe(true)
  })

  it('cancels the question when the grant is revoked', async () => {
    const stops: AbortSignal[] = []
    const { broker, grant } = await setup(DOH, {}, ['*:*'], { post: hanging(stops) })
    const waiting = rejection(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' }))
    await vi.waitFor(() => { expect(stops).toHaveLength(1) })
    await broker.revoke(APP, grant.id)
    expect((await waiting).code).toBe('revoked')
    expect(stops[0]?.aborted).toBe(true)
  })
})

describe('the person\'s route is never gone around', () => {
  const DOH_PATH = '/dns-query'
  let tls: TlsFixture
  let port = 0
  const posted: string[] = []
  let server: ReturnType<typeof createHttpsServer>

  beforeAll(async () => {
    tls = generateTlsFixture('dns.quad9.net')
    server = createHttpsServer({ cert: tls.leafCert, key: tls.leafKey }, (request, response) => {
      const chunks: Buffer[] = []
      request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
      request.on('end', () => {
        posted.push(`${request.method ?? ''} ${request.url ?? ''} ${request.headers.host ?? ''}`)
        response.writeHead(200, { 'content-type': 'application/dns-message' })
        response.end(Buffer.from(reply(Uint8Array.from(Buffer.concat(chunks)), zone('mail.example.net', 15))))
      })
    })
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    port = (server.address() as AddressInfo).port
  })
  afterAll(async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) })

  const routeTo = (opened: string[]): Route => ({
    provider: { connect: async (host, asked) => { opened.push(`${host}:${String(asked)}`); return await connectLocal(port) } }
  })

  it('asks the provider by name through the route, with no system server and no request of Orivon\'s own', async () => {
    const opened: string[] = []
    const proxyConfigured = vi.fn(async () => true)
    const { broker, post } = await setup(DOH, { routeFor: () => routeTo(opened), proxyConfigured }, ['*:*'], { routedCa: tls.caCert })
    const mark = fixture.asked.length
    const records = await broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })
    expect(records.map((record) => record.type)).toEqual([15])
    expect(opened).toEqual(['dns.quad9.net:443'])
    expect(posted).toEqual([`POST ${DOH_PATH} dns.quad9.net`])
    expect(post).not.toHaveBeenCalled()
    expect(askedSince(mark)).toEqual([])
    // The route is the app's proxy, so the system's is not asked about.
    expect(proxyConfigured).not.toHaveBeenCalled()
  })

  it('refuses, asking nothing, where the setting names no provider a route can reach', async () => {
    const opened: string[] = []
    const { broker, post } = await setup(SYSTEM, { routeFor: () => routeTo(opened) })
    const mark = fixture.asked.length
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'denied' })
    expect([opened, askedSince(mark), post.mock.calls]).toEqual([[], [], []])
  })

  it('goes by the way of the page that asks: through its tunnel, beside a page of the same origin in none that asks the same at the same moment', async () => {
    const opened: string[] = []
    const { broker, post } = await setup(DOH, { routeFor: (_key, way) => way === 't-0123456789abcdef' ? routeTo(opened) : undefined }, ['*:*'], { routedCa: tls.caCert })
    const mark = posted.length
    const question = { hostname: 'mail.example.net', type: 'MX' } as const
    await broker.net.resolve(APP, question, 't-0123456789abcdef')
    expect([opened, posted.length - mark, post.mock.calls.length], 'through the tunnel alone').toEqual([['dns.quad9.net:443'], 1, 0])
    await broker.net.resolve(APP, question, 'own')
    expect([opened.length, posted.length - mark, post.mock.calls.length], 'and directly for the page in none').toEqual([1, 1, 1])
    await Promise.all([broker.net.resolve(APP, question, 'own'), broker.net.resolve(APP, question, 't-0123456789abcdef')])
    expect([opened.length, posted.length - mark, post.mock.calls.length], 'neither is answered by the other\'s question').toEqual([2, 2, 2])
  })

  it('asks this computer\'s servers nothing for a page in a tunnel, though a page of the same origin in none asks them', async () => {
    const opened: string[] = []
    const { broker, post } = await setup(SYSTEM, { routeFor: (_key, way) => way === 'socks5' ? routeTo(opened) : undefined })
    const mark = fixture.asked.length
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' }, 'socks5')).rejects.toMatchObject({ code: 'denied' })
    expect([opened, askedSince(mark), post.mock.calls]).toEqual([[], [], []])
    await broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' }, 'own')
    expect(askedSince(mark)).toHaveLength(1)
  })

  it('refuses a certificate that is not the provider\'s', async () => {
    const opened: string[] = []
    const other = generateTlsFixture('dns.quad9.net')
    const { broker } = await setup(DOH, { routeFor: () => routeTo(opened) }, ['*:*'], { routedCa: other.caCert })
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'unreachable' })
  })

  it('fails when the route cannot connect, and asks no other way', async () => {
    const { broker, post } = await setup(DOH, { routeFor: () => ({ provider: { connect: async () => { throw new Error('the tunnel is down at 10.9.9.9') } } }) })
    const mark = fixture.asked.length
    const error = await rejection(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' }))
    expect(error.code).toBe('unreachable')
    expect(error.message).not.toContain('10.9.9.9')
    expect([askedSince(mark), post.mock.calls]).toEqual([[], []])
  })

  it.each([['DNS over HTTPS', DOH], ['the system\'s servers', SYSTEM]])('behind a system proxy asks neither %s nor anything else', async (_what, where) => {
    const { broker, post } = await setup(where as DnsWhere, { proxyConfigured: async () => true })
    const mark = fixture.asked.length
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'denied' })
    expect([askedSince(mark), post.mock.calls]).toEqual([[], []])
  })
})

describe('an app whose way out moves', () => {
  it('asks nothing outside a tunnel it was put on while the system was asked about its proxy', async () => {
    let route: Route | undefined
    const { broker, post } = await setup(DOH, {
      routeFor: () => route,
      proxyConfigured: async () => {
        route = { provider: { connect: async () => { throw new Error('no tunnel here') } } }
        return false
      }
    })
    const mark = fixture.asked.length
    await expect(broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX' })).rejects.toMatchObject({ code: 'revoked' })
    expect(post).not.toHaveBeenCalled()
    expect(askedSince(mark)).toEqual([])
  })

  it('does not join a question on its way through another tunnel', async () => {
    const dialled: string[] = []
    const through = (name: string): Route => ({ provider: { connect: async (_host, _port, signal) => await new Promise((_resolve, reject) => { dialled.push(name); signal.addEventListener('abort', () => { reject(new Error('left')) }) }) } })
    let route = through('one')
    const { broker } = await setup(DOH, { routeFor: () => route })
    const leave = new AbortController()
    const ask = async (): Promise<unknown> => await broker.net.resolve(APP, { hostname: 'mail.example.net', type: 'MX', signal: leave.signal }).catch(() => undefined)
    const first = ask()
    await vi.waitFor(() => { expect(dialled).toEqual(['one']) })
    route = through('two')
    const second = ask()
    await vi.waitFor(() => { expect(dialled).toEqual(['one', 'two']) })
    leave.abort()
    await Promise.all([first, second])
  })
})
