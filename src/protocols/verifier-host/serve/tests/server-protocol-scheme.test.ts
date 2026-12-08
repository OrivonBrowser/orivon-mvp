// The pages of a scheme an integration claims, served by the loopback server from a mount of its row: the status and headers the answer may carry
// go under the core's own, a page of the row's own error is served, and the scheme's endpoint redirects once the row has spelled the name.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { IPFS, createIpfsAddressResolvers } from '../../../../packages/ipfs/reader/tests/ipfs-protocol.test-helpers.js'
import { ResolutionError, SourceHeld } from '../../../resolution/records.js'
import type { GatheredFile, GatherRange, MountedSite } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { NoIntegrationNow, OpensOnlyFrom } from '../../scheme-answerer.js'
import { FAILURE_HEADER, HELD_FAILURE } from '../../../../loader/fetch/content-root.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'

const claim = (followsNames = false): SchemeClaim => ({ scheme: 'fixproto', followsNames, by: { row: 'p0123456789ab', name: 'Fixture <Protocol>', site: 'fixture.example' } })
const BODY = new TextEncoder().encode('0123456789')

interface Seen { path: string, query: string | undefined, range: GatherRange | undefined }
const seen: Seen[] = []
type Made = Omit<Partial<GatheredFile>, 'body'> & { body?: Uint8Array }
let answer: (path: string) => Made = () => ({})
let mounting: () => Promise<void> = async () => {}
let identity: string | undefined = 'fixproto:hello'
/** The version the row names for its mount, when it names one. */
let version: string | undefined = 'u1'
/** The mount the table holds: every request is served from it, as from a cached site, until the test makes another. Unset, each request is a mount of its own. */
let held: MountedSite | undefined
const canonicalCalls: string[] = []
const canonicalPartitions: Array<string | undefined> = []
let canonicalAnswer: (written: string) => Promise<string> = async (written) => written.toLowerCase()

function siteOf (): MountedSite {
  return {
    gatherer: 'p0123456789ab',
    servedFrom: { source: 'p0123456789ab', checks: 'unchecked' },
    root: identity === undefined ? undefined : { identity },
    ...(version === undefined ? {} : { version }),
    pointers: [],
    ddoc: () => ({ status: 'unchecked', refusals: [] }),
    open: async (path, range, _signal, _report, query) => {
      seen.push({ path, query, range })
      const made = answer(path)
      const body = made.body ?? BODY
      const part = range === undefined ? body : body.subarray(range.start, range.end + 1)
      return { servedPath: path, size: body.length, ...made, body: (async function * () { if (part.length > 0) yield part })() }
    }
  }
}

const choices: Array<{ host: string, scope: string | undefined }> = []
const sites: ServedSites = {
  get: async (host, _partition, _route, _retry, _fresh, choice): Promise<SiteRecord> => {
    choices.push({ host, scope: choice?.scope })
    await mounting()
    return { site: held ?? siteOf(), resolver: 'p0123456789ab', mountedAt: Date.now(), candidates: [], recordTypes: [] }
  },
  latest: async (): Promise<SiteRecord> => await sites.get('', undefined)
}

const registry = new ProtocolRegistry([
  defineProtocol(ENS, { resolvers: [], sources: [] }),
  defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })
])
let server: Server
let port: number

beforeAll(async () => {
  registry.addresses.claimSchemes([claim()])
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, async (_scheme, written, _signal, _scope, partition) => { canonicalCalls.push(written); canonicalPartitions.push(partition); return await canonicalAnswer(written) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, text: string }

async function get (host: string, path = '/', headers: Record<string, string> = {}, method = 'GET'): Promise<Reply> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

const HOST = 'hello.fixproto.orivon'

describe('a page of a scheme an integration claims', () => {
  it('is served with the core\'s headers over the answer\'s, the answer\'s policy beside the core\'s, and its row and identity as the ETag', async () => {
    seen.length = 0
    identity = 'fixproto:hello'
    answer = () => ({ contentType: 'text/plain; charset=utf-8', status: 200, headers: { 'content-language': 'it', 'content-security-policy': "default-src 'none'", 'x-frame-options': 'DENY', 'cache-control': 'public, max-age=999', etag: '"theirs"' } })
    const reply = await get(HOST, '/page?x=1&y=2')
    expect(reply.status).toBe(200)
    expect(reply.text).toBe('0123456789')
    expect(reply.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(reply.headers['content-language']).toBe('it')
    expect(reply.headers['x-frame-options']).toBe('DENY')
    expect(reply.headers['content-security-policy']).toBe("treat-as-public-address; frame-ancestors 'self', default-src 'none'")
    expect(reply.headers['x-content-type-options']).toBe('nosniff')
    expect(reply.headers['cache-control']).toBe('no-cache')
    expect(reply.headers['etag']).toBe('"p0123456789ab/fixproto:hello@u1"')
    expect(reply.headers['accept-ranges']).toBe('bytes')
    expect(reply.headers['content-length']).toBe('10')
    expect(reply.headers['x-orivon-loaded-under']).toBe('unchecked-https')
    expect(seen).toEqual([{ path: '/page', query: 'x=1&y=2', range: undefined }])
  })

  it('is kept by nothing when the mount names no identity', async () => {
    identity = undefined
    answer = () => ({ status: 200 })
    const reply = await get(HOST, '/')
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['etag']).toBeUndefined()
    identity = 'fixproto:hello'
  })

  it('answers a revalidation of the row\'s identity with 304 and asks the row for nothing', async () => {
    seen.length = 0
    const reply = await get(HOST, '/page', { 'if-none-match': '"p0123456789ab/fixproto:hello@u1"' })
    expect(reply.status).toBe(304)
    expect(seen).toHaveLength(0)
  })

  it('tells two mounts of a row that names no version apart: its own mount\'s tag answers 304, and no other mount is answered from it', async () => {
    version = undefined
    held = siteOf()
    answer = () => ({ status: 200 })
    try {
      const first = await get(HOST, '/page')
      expect(first.headers['etag']).toMatch(/^"p0123456789ab\/fixproto:hello#[A-Za-z0-9_-]+"$/)
      expect((await get(HOST, '/page', { 'if-none-match': String(first.headers['etag']) })).status).toBe(304)
      held = siteOf()
      const remounted = await get(HOST, '/page', { 'if-none-match': String(first.headers['etag']) })
      expect(remounted.status).toBe(200)
      expect(remounted.text).toBe('0123456789')
      expect(remounted.headers['etag']).not.toBe(first.headers['etag'])
    } finally {
      version = 'u1'
      held = undefined
    }
  })

  it('tells two versions of one identity apart, and answers 304 to the tag of a mount that read the same version', async () => {
    held = siteOf()
    answer = () => ({ status: 200 })
    try {
      const first = await get(HOST, '/page')
      expect(first.headers['etag']).toBe('"p0123456789ab/fixproto:hello@u1"')
      version = 'u2'
      held = siteOf()
      const newer = await get(HOST, '/page', { 'if-none-match': String(first.headers['etag']) })
      expect(newer.status).toBe(200)
      expect(newer.headers['etag']).toBe('"p0123456789ab/fixproto:hello@u2"')
      version = 'u1'
      held = siteOf()
      expect((await get(HOST, '/page', { 'if-none-match': String(first.headers['etag']) })).status).toBe(304)
    } finally {
      version = 'u1'
      held = undefined
    }
  })

  it('serves a range of a plain answer as 206 from the offsets it is made of, and 416 past the end', async () => {
    answer = () => ({ status: 200 })
    const part = await get(HOST, '/page', { range: 'bytes=2-4' })
    expect(part.status).toBe(206)
    expect(part.text).toBe('234')
    expect(part.headers['content-range']).toBe('bytes 2-4/10')
    expect(seen.at(-1)?.range).toEqual({ start: 2, end: 4 })
    const past = await get(HOST, '/page', { range: 'bytes=50-60' })
    expect(past.status).toBe(416)
    expect(past.headers['content-range']).toBe('bytes */10')
  })

  it('serves the row\'s own 404 with its body, as the answer to this request alone: no range, no ETag, nothing kept', async () => {
    answer = () => ({ status: 404, body: new TextEncoder().encode('no such page here'), headers: { 'content-language': 'it' } })
    const reply = await get(HOST, '/missing', { range: 'bytes=0-1' })
    expect(reply.status).toBe(404)
    expect(reply.text).toBe('no such page here')
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.headers['etag']).toBeUndefined()
    expect(reply.headers['accept-ranges']).toBeUndefined()
    expect(reply.headers['content-range']).toBeUndefined()
    expect(reply.headers['content-language']).toBe('it')
  })

  it('serves a redirect with the location the answer checked, and a 204 with no length and no body', async () => {
    answer = () => ({ status: 301, body: new Uint8Array(0), headers: { location: '/elsewhere' } })
    const moved = await get(HOST, '/old')
    expect([moved.status, moved.headers['location']]).toEqual([301, '/elsewhere'])
    answer = () => ({ status: 204, body: new Uint8Array(0), size: 0 })
    const none = await get(HOST, '/none')
    expect(none.status).toBe(204)
    expect(none.headers['content-length']).toBeUndefined()
    expect(none.text).toBe('')
  })

  it('serves a HEAD with the headers of the GET and no body', async () => {
    answer = () => ({ status: 200 })
    const head = await get(HOST, '/page', {}, 'HEAD')
    expect(head.status).toBe(200)
    expect(head.headers['content-length']).toBe('10')
    expect(head.text).toBe('')
  })

  it('refuses a service worker script that names no leaf of a declared tree, whatever the integration said about its bytes', async () => {
    answer = () => ({ status: 200 })
    const reply = await get(HOST, '/sw.js', { 'service-worker': 'script' })
    expect(reply.status).toBe(403)
    expect(reply.text).toContain('cannot install a service worker')
  })
})

describe('an error on a page of a scheme an integration claims', () => {
  it('shows the row\'s words as the integration\'s own, under its name as plain text, beside the browser\'s own', async () => {
    mounting = async () => { throw new ResolutionError('not-found', 'Fixture has nothing at fixproto://hello', false, 'no such <b>name</b> in this table') }
    const reply = await get(HOST, '/')
    mounting = async () => {}
    expect(reply.status).toBe(404)
    expect(reply.text).toContain('Nothing here')
    expect(reply.text).toContain('Fixture has nothing at fixproto://hello')
    expect(reply.text).toContain('The integration <strong>Fixture &#60;Protocol&#62;</strong> from <strong>fixture.example</strong> says: <q>no such &#60;b&#62;name&#60;/b&#62; in this table</q>')
    expect(reply.text).not.toContain('<b>')
    expect(reply.text).not.toContain('<script')
  })

  it('says no integration is on for the scheme when the row is no longer the active one, with a way to try again', async () => {
    mounting = async () => { throw new NoIntegrationNow('fixproto') }
    const reply = await get(HOST, '/')
    mounting = async () => {}
    expect(reply.status).toBe(404)
    expect(reply.text).toContain('No integration serves this address')
    expect(reply.text).toContain('Settings, under Integrations, Protocols')
    expect(reply.text).toContain('Try again')
  })
})

describe('the endpoint of a scheme an integration claims', () => {
  it('redirects to the origin of the spelling the row gives the name, keeping the path and the query, once the row has been asked', async () => {
    canonicalCalls.length = 0
    canonicalAnswer = async (written) => written.toLowerCase()
    const reply = await get('fixproto.orivon', '/Hello/some/path?x=1')
    expect(reply.status).toBe(301)
    expect(reply.headers['location']).toBe('https://hello.fixproto.orivon/some/path?x=1')
    expect(canonicalCalls).toEqual(['Hello'])
  })

  it('asks the row in the space of the page the request is stamped for, and in none when it is stamped for no page', async () => {
    canonicalCalls.length = 0
    canonicalPartitions.length = 0
    canonicalAnswer = async (written) => written.toLowerCase()
    await get('fixproto.orivon', '/Hello/', { 'x-orivon-partition': 'https://some.page.example' })
    await get('fixproto.orivon', '/Hello/')
    expect(canonicalPartitions).toEqual(['https://some.page.example', undefined])
  })

  it('shows the row\'s refusal as the integration\'s words and sends nowhere', async () => {
    canonicalAnswer = async () => { throw new ResolutionError('invalid-name', 'Fixture refused fixproto://x1', false, 'a name is letters only') }
    const reply = await get('fixproto.orivon', '/x1/')
    expect(reply.status).toBe(400)
    expect(reply.headers['location']).toBeUndefined()
    expect(reply.text).toContain('says: <q>a name is letters only</q>')
  })

  it('fails a name that cannot be one host label with the words that say so', async () => {
    canonicalAnswer = async () => 'a'.repeat(70)
    const reply = await get('fixproto.orivon', '/anything/')
    expect(reply.status).toBe(400)
    expect(reply.text).toContain('to be a host of its own')
  })

  it('asks the row nothing for an address that is not validly written', async () => {
    canonicalCalls.length = 0
    expect((await get('fixproto.orivon', '/%E0%A4%A/')).status).toBe(400)
    expect((await get('fixproto.orivon', `/${'a'.repeat(300)}/`)).status).toBe(400)
    expect(canonicalCalls).toEqual([])
  })

  it('sends a name under a top-level domain the scheme follows to that name\'s own origin without asking the row, and asks it for a scheme that follows none', async () => {
    canonicalCalls.length = 0
    canonicalAnswer = async (written) => written.toLowerCase()
    registry.addresses.claimSchemes([claim(true)])
    const followed = await get('fixproto.orivon', '/vitalik.eth/page')
    expect([followed.status, followed.headers['location']]).toEqual([301, 'https://vitalik.eth/page'])
    expect(canonicalCalls).toEqual([])
    registry.addresses.claimSchemes([claim(false)])
    const not = await get('fixproto.orivon', '/vitalik.eth/page')
    expect(not.headers['location']).toBe('https://vitalik-eth.fixproto.orivon/page')
    expect(canonicalCalls).toEqual(['vitalik.eth'])
  })

  it('answers the no-integration page once the claim is gone', async () => {
    registry.addresses.claimSchemes([])
    const reply = await get('fixproto.orivon', '/hello/')
    expect(reply.status).toBe(404)
    expect(reply.text).toContain('No integration serves this address')
    registry.addresses.claimSchemes([claim()])
  })
})

describe('a page of a scheme an integration claims, held back by the shell', () => {
  it('is answered with the holding page, and the shell is told the integration is the server', async () => {
    const notices: Array<{ host: string, row: string, server?: string, navigation: boolean }> = []
    const held = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, (notice) => { notices.push(notice) }, undefined, async (_scheme, written) => written)
    await new Promise<void>((resolve) => held.listen(0, '127.0.0.1', resolve))
    const [kept, keptMounting] = [port, mounting]
    port = (held.address() as AddressInfo).port
    mounting = async () => { throw new SourceHeld('p0123456789ab', 'held', 'Fixture <Protocol>') }
    try {
      const reply = await get(HOST, '/', { 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' })
      expect(reply.headers[FAILURE_HEADER]).toBe(HELD_FAILURE)
      expect(reply.status).toBe(503)
      expect(notices).toEqual([{ host: HOST, row: 'p0123456789ab', server: 'Fixture <Protocol>', navigation: true }])
    } finally {
      port = kept
      mounting = keptMounting
      held.close()
    }
  })
})

describe('a scheme held for the pages of one site', () => {
  const SCOPE = 'abcDEF_-123abcDEF_-123'
  const held: SchemeClaim = { ...claim(), onlyFrom: 'fixa.eth' }
  const scopes: Array<string | undefined> = []
  let heldServer: Server
  let heldPort: number
  const getHeld = async (host: string, path: string, headers: Record<string, string> = {}): Promise<Reply> => await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: heldPort, path, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })

  beforeAll(async () => {
    const own = new ProtocolRegistry([
      defineProtocol(ENS, { resolvers: [], sources: [] }),
      defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })
    ])
    own.addresses.claimSchemes([held])
    heldServer = createVerifierServer(own, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, async (_scheme, written, _signal, scope) => {
      scopes.push(scope)
      if (scope === undefined) throw new OpensOnlyFrom('fixproto', 'fixa.eth')
      return written.toLowerCase()
    })
    await new Promise<void>((resolve) => heldServer.listen(0, '127.0.0.1', resolve))
    heldPort = (heldServer.address() as AddressInfo).port
  })
  afterAll(() => { heldServer.close() })

  it('hands the scope the shell stamped to the row when it spells the name of the endpoint\'s address', async () => {
    scopes.length = 0
    const reply = await getHeld('fixproto.orivon', '/Hello/a?x=1', { 'x-orivon-protocol-scope': SCOPE })
    expect(reply.status).toBe(301)
    expect(reply.headers['location']).toBe('https://hello.fixproto.orivon/a?x=1')
    expect(scopes).toEqual([SCOPE])
  })

  it('hands a value that is not the shape of a token to no one: the address is spelled with no scope', async () => {
    scopes.length = 0
    await getHeld('fixproto.orivon', '/Hello', { 'x-orivon-protocol-scope': 'guess' }).catch(() => undefined)
    expect(scopes).toEqual([undefined])
  })

  it('says the scheme opens only from the site, with a link that adds the integration to the browser, when the endpoint is reached with no scope', async () => {
    const reply = await getHeld('fixproto.orivon', '/hello')
    expect(reply.status).toBe(403)
    expect(reply.text).toContain('fixproto:// opens only from fixa.eth')
    expect(reply.text).toContain('href="#orivon-add-to-browser"')
    expect(reply.text).toContain('Add to browser')
    expect(reply.headers['content-security-policy']).toContain("default-src 'none'")
    expect(reply.headers['cache-control']).toBe('no-store')
  })

  it('keeps a mount a scope made apart from the one a load with none asks for, by naming the scope with the mount: a page and its files carry it, whoever\'s page asked', async () => {
    choices.length = 0
    await getHeld(HOST, '/page', { 'x-orivon-protocol-scope': SCOPE })
    await getHeld(HOST, '/page', { 'x-orivon-protocol-scope': SCOPE, 'x-orivon-partition': 'https://elsewhere.eth' })
    await getHeld(HOST, '/page')
    expect(choices.map((choice) => choice.scope)).toEqual([SCOPE, SCOPE, undefined])
  })
})
