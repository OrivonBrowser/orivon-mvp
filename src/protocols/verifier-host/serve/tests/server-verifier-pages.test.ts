// Which responses of the loopback server say they are the verifier's own page (`VERIFIER_PAGE_HEADER`): every error page, the page that says a scheme opens only
// from a site, and the answer to the link that asks for a source; and which never do: a site's content, whatever status it came with.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { IPFS, createIpfsAddressResolvers } from '../../../../packages/ipfs/reader/tests/ipfs-protocol.test-helpers.js'
import { ResolutionError, SourceHeld } from '../../../resolution/records.js'
import type { GatheredFile, MountedSite } from '../../../resolution/providers.js'
import { NoIntegrationNow, OpensOnlyFrom } from '../../scheme-answerer.js'
import { SourceConsent } from '../../gateway-consent.js'
import { browserProof } from '../../../../loader/fetch/browser-proof.js'
import { BROWSER_PROOF_HEADER, FAILURE_HEADER, HELD_FAILURE, PARTITION_HEADER, VERIFIER_PAGE_HEADER } from '../../../../loader/fetch/content-root.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import { ShellRelay } from '../shell-relay.js'
import type { ServedSites, SiteRecord } from '../sites.js'

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const HOST = 'read.eth'
const PARTITION = `https://${HOST}`
const BODY = Buffer.from('hello')

/** What the next request finds: a failure to throw, or the file its site opens. */
let failure: unknown
let file: Partial<GatheredFile> = {}

const site: MountedSite = {
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async (path, range) => ({ servedPath: path, size: BODY.length, body: (async function * () { yield range === undefined ? BODY : BODY.subarray(range.start, range.end + 1) })(), ...file }),
  ddoc: () => ({ status: 'met', refusals: [] })
}
const found = async (): Promise<SiteRecord> => {
  if (failure !== undefined) throw failure
  return { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }
}
const sites: ServedSites = { get: found, latest: found }

const registry = new ProtocolRegistry([
  defineProtocol(ENS, { resolvers: [], sources: [] }),
  defineProtocol(IPFS, { resolvers: createIpfsAddressResolvers({ resolveTxt: async () => { throw new Error('this test resolves no DNS name') } }) })
])
const consent = new SourceConsent()
let server: Server
let port: number

beforeAll(async () => {
  routeDomains('eth')
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, consent)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close(); routeNothing() })

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, text: string }

async function get (path = '/', headers: Record<string, string> = {}, host = HOST, method = 'GET', at = port): Promise<Reply> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: at, path, method, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

describe('a page the verifier writes in place of a site\'s content', () => {
  it.each([
    ['not-found', new ResolutionError('not-found', 'no such path'), 404],
    ['invalid-name', new ResolutionError('invalid-name', 'not a name'), 400],
    ['unsupported', new ResolutionError('unsupported', 'a kind of site this build cannot load'), 501],
    ['unverifiable', new ResolutionError('unverifiable', 'does not hash to its CID'), 502],
    ['unverifiable', new ResolutionError('unverifiable', 'every gateway sent bytes that failed their hash', true), 502],
    ['not-synced', new ResolutionError('not-synced', 'the light client is syncing'), 503],
    ['unavailable', new ResolutionError('unavailable', 'no gateway answered'), 502],
    ['unavailable', new Error('something no one named'), 502],
    ['held', new SourceHeld('https', 'the https row is a source Orivon cannot check', 'pick.example.org'), 503],
    ['held-node', new SourceHeld('ipfs-node', 'a node does not prove its answer', undefined, 'dRPC'), 503],
    ['held-resolver', new SourceHeld('ipfs-node', 'a resolver does not prove its answer', undefined, 'Fixture names', true), 503],
    ['no-integration', new NoIntegrationNow('fixproto'), 404],
    ['opens-only', new OpensOnlyFrom('fixproto', 'site.example'), 403]
  ])('carries the kind, %s, in the verifier-page header', async (kind, error, status) => {
    failure = error
    try {
      const reply = await get()
      expect(reply.status).toBe(status)
      expect(reply.headers[VERIFIER_PAGE_HEADER]).toBe(kind)
      expect(reply.headers['content-type']).toBe('text/html; charset=utf-8')
      expect(reply.headers['cache-control']).toBe('no-store')
      expect(reply.headers['content-security-policy']).toBe("default-src 'none'; style-src 'unsafe-inline'; treat-as-public-address; frame-ancestors 'self'")
    } finally {
      failure = undefined
    }
  })

  it('keeps the headers it set before it named its kind: the failure word of a check that failed or of a held site, and none for a source that lied', async () => {
    const wordOf = async (error: unknown): Promise<string | string[] | undefined> => {
      failure = error
      try { return (await get()).headers[FAILURE_HEADER] } finally { failure = undefined }
    }
    expect(await wordOf(new ResolutionError('unverifiable', 'does not hash to its CID'))).toBe('unverifiable')
    expect(await wordOf(new ResolutionError('unverifiable', 'every gateway lied', true))).toBeUndefined()
    expect(await wordOf(new SourceHeld('https', 'held', 'pick.example.org'))).toBe(HELD_FAILURE)
    expect(await wordOf(new ResolutionError('not-found', 'no such path'))).toBeUndefined()
  })

  it('is the page of a host under the address suffix no integration answers, which has no mount to fail', async () => {
    const reply = await get('/', {}, 'hello.nope.orivon')
    expect(reply.status).toBe(404)
    expect(reply.headers[VERIFIER_PAGE_HEADER]).toBe('no-integration')
  })

  it('is the answer to the link that asks for a source, whether it refuses it or follows it, and never the page of a request that is not that link', async () => {
    const refused = await get('/.orivon/load-through?source=https&token=guess&to=%2F')
    expect(refused.status).toBe(403)
    expect(refused.headers[VERIFIER_PAGE_HEADER]).toBe('consent')
    const token = consent.tokenFor(PARTITION, 'https')
    const followed = await get(`/.orivon/load-through?source=https&token=${token}&to=%2Fpage`, { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1', [PARTITION_HEADER]: PARTITION })
    expect(followed.status).toBe(303)
    expect(followed.headers['location']).toBe('/page')
    expect(followed.headers[VERIFIER_PAGE_HEADER]).toBe('consent')
  })
})

describe('the press of the link that asks for a source', () => {
  it('counts only with the proof that this browser made the request for this host', async () => {
    const own = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, consent, undefined, new ShellRelay({ post: () => {}, ownReadToken: 'this run' }))
    await new Promise<void>((resolve) => own.listen(0, '127.0.0.1', resolve))
    try {
      const press = async (extra: Record<string, string>): Promise<number> => (await get(`/.orivon/load-through?source=https&token=${consent.tokenFor(PARTITION, 'https')}&to=%2F`, { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1', [PARTITION_HEADER]: PARTITION, ...extra }, HOST, 'GET', (own.address() as AddressInfo).port)).status
      expect(await press({})).toBe(403)
      expect(await press({ [BROWSER_PROOF_HEADER]: browserProof('this run', 'other.eth') })).toBe(403)
      expect(await press({ [BROWSER_PROOF_HEADER]: browserProof('this run', HOST) })).toBe(303)
    } finally {
      own.close()
    }
  })
})

describe('a site\'s content', () => {
  it('never carries the verifier-page header: not a file, not a ranged read, not a validator\'s 304, not a HEAD', async () => {
    file = {}
    const whole = await get('/index.html')
    expect(whole.status).toBe(200)
    expect(whole.text).toBe('hello')
    expect(whole.headers[VERIFIER_PAGE_HEADER]).toBeUndefined()
    expect((await get('/index.html', { range: 'bytes=0-1' })).headers[VERIFIER_PAGE_HEADER]).toBeUndefined()
    const unchanged = await get('/index.html', { 'if-none-match': `"${ROOT}"` })
    expect(unchanged.status).toBe(304)
    expect(unchanged.headers[VERIFIER_PAGE_HEADER]).toBeUndefined()
    expect((await get('/index.html', {}, HOST, 'HEAD')).headers[VERIFIER_PAGE_HEADER]).toBeUndefined()
  })

  it('never carries it on a status the site chose, a 404 included: an answer of the site\'s own is no page of the verifier\'s', async () => {
    file = { status: 404, headers: { 'content-language': 'it' } }
    try {
      const reply = await get('/missing')
      expect(reply.status).toBe(404)
      expect(reply.text).toBe('hello')
      expect(reply.headers['content-language']).toBe('it')
      expect(reply.headers[VERIFIER_PAGE_HEADER]).toBeUndefined()
    } finally {
      file = {}
    }
  })
})
