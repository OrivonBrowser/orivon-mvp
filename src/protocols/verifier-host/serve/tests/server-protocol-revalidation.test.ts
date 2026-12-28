// A page of a scheme an integration claims, revalidated by the browser: the 304 never replaces the policy its row narrowed the core's with, and a tag
// one row gave validates nothing another row serves, whatever identity the two share or whenever the scheme's row changed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { MountedSite, NameResolver } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'

const ROW_A = 'p0123456789ab'
const ROW_B = 'pbbbbbbbbbbbb'
const claimOf = (row: string, name: string): SchemeClaim => ({ scheme: 'fixproto', followsNames: false, by: { row, name } })
const BODIES: Record<string, string> = { [ROW_A]: '<script>document.title = "from A"</script>', [ROW_B]: '<p>from B</p>' }
const HOST = 'hello.fixproto.orivon'

/** The path each row was asked to open, by row. */
const opened: Array<{ row: string, path: string }> = []
/** Which row the table's mount belongs to: what `Sites` would hold for the host. */
let mountedBy = ROW_A

/** The mount the table holds for each row, as `Sites` caches one: every request of a test is served from it. */
const mounts = new Map<string, MountedSite>()
/** The version the row names for its mount, when it names one. */
let version: string | undefined
const siteOf = (row: string): MountedSite => {
  const held = mounts.get(row)
  if (held !== undefined) return held
  const made = mountOf(row)
  mounts.set(row, made)
  return made
}

function mountOf (row: string): MountedSite {
  const body = new TextEncoder().encode(BODIES[row])
  return {
    gatherer: row,
    servedFrom: { source: row, checks: 'unchecked' },
    root: { identity: 'fixproto:hello' },
    ...(version === undefined ? {} : { version }),
    pointers: [],
    ddoc: () => ({ status: 'unchecked', refusals: [] }),
    open: async (path) => {
      opened.push({ row, path })
      return { servedPath: path, size: body.length, contentType: 'text/html', status: 200, headers: { 'content-security-policy': "script-src 'none'" }, body: (async function * () { yield body })() }
    }
  }
}

const sites: ServedSites = {
  get: async (): Promise<SiteRecord> => ({ site: siteOf(mountedBy), resolver: mountedBy, mountedAt: Date.now(), candidates: [], recordTypes: [] }),
  latest: async (): Promise<SiteRecord> => await sites.get('', undefined)
}
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
let server: Server
let port: number

beforeAll(async () => {
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, async (_scheme, written) => written)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })
beforeEach(() => {
  opened.length = 0
  mounts.clear()
  version = 'v1'
  mountedBy = ROW_A
  registry.addresses.claimSchemes([claimOf(ROW_A, 'First')])
})

interface Reply { status: number, headers: Record<string, string | string[] | undefined>, text: string }

async function get (headers: Record<string, string> = {}): Promise<Reply> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/narrowed', servername: HOST, rejectUnauthorized: false, headers: { host: HOST, 'sec-fetch-site': 'none', ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
    })
    req.on('error', reject)
    req.end()
  })
}

/** The scheme's row is now `row`, as the person's choice or the end of a scope makes it, and the host's table has mounted the host through it. */
function changeRowTo (row: string): void {
  registry.addresses.claimSchemes([claimOf(row, 'Second')])
  mountedBy = row
}

describe('a revalidated page of a claimed scheme', () => {
  it('keeps the policy its row narrowed the core\'s with: the 304 carries no policy of its own, so the stored one stands', async () => {
    const first = await get()
    expect(first.headers['content-security-policy']).toBe("treat-as-public-address; frame-ancestors 'self', script-src 'none'")
    const asked = opened.length
    const again = await get({ 'if-none-match': String(first.headers['etag']) })
    expect(again.status).toBe(304)
    expect(again.headers['content-security-policy']).toBeUndefined()
    expect(again.headers['etag']).toBe(first.headers['etag'])
    expect(opened).toHaveLength(asked)
  })

  it('is tagged with the row that served it as well as the identity the row chose', async () => {
    const first = await get()
    expect(first.headers['etag']).toBe(`"${ROW_A}/fixproto:hello@v1"`)
    expect(first.headers['cache-control']).toBe('no-cache')
  })

  it('is not answered 304 by a tag another row gave, though the new row names the same identity', async () => {
    const first = await get()
    changeRowTo(ROW_B)
    const again = await get({ 'if-none-match': String(first.headers['etag']) })
    expect(again.status).toBe(200)
    expect(again.text).toBe(BODIES[ROW_B])
    expect(again.headers['etag']).toBe(`"${ROW_B}/fixproto:hello@v1"`)
    expect(opened.at(-1)).toEqual({ row: ROW_B, path: '/narrowed' })
  })

  it('is not answered 304 by a tag its own row gave once the row is no longer the scheme\'s, and says the page now comes from another integration', async () => {
    const first = await get()
    registry.addresses.claimSchemes([claimOf(ROW_B, 'Second')])
    const stale = await get({ 'if-none-match': String(first.headers['etag']) })
    expect(stale.status).not.toBe(304)
    expect(stale.text).not.toContain('from A')
    expect(opened).toHaveLength(1)
  })

  it('is answered 304 to its own row\'s tag again once that row is the scheme\'s', async () => {
    const first = await get()
    changeRowTo(ROW_B)
    changeRowTo(ROW_A)
    const again = await get({ 'if-none-match': String(first.headers['etag']) })
    expect(again.status).toBe(304)
  })
})

// A name's page a row a protocol brought read through an integration is served at the name's own origin, with no claim on the host: the integration the page was read
// through is what names its tag and what keeps the 304 from widening its policy, and it is answered again only while the table still holds that integration as a reader.
describe('a revalidated page of a name that an integration read for a row a protocol brought', () => {
  const NAME = 'x.example.eth'
  const stub: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [] }
  const named = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [stub], sources: [] })])
  let reader = ROW_A
  /** The integrations the table holds as readers of the rows protocols brought, as the host's start leaves them: the handles `servedFrom.via` is checked against. */
  const holdReaders = (...handles: string[]): void => { named.readers.clear(); for (const handle of handles) named.readers.add(handle) }
  /** The mount the table holds for the name through each reader, as `Sites` caches one. */
  const viaMounts = new Map<string, MountedSite>()
  const mountedThrough = (row: string): MountedSite => {
    const held = viaMounts.get(row)
    if (held !== undefined) return held
    const made = { ...siteOf(row), root: { identity: 'eip155:1:ab@1' }, servedFrom: { source: 'web3', checks: 'unchecked' as const, via: { id: row, name: 'Reader' } } }
    viaMounts.set(row, made)
    return made
  }
  const read = async (): Promise<SiteRecord> => ({ site: mountedThrough(reader), resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] })
  let namedServer: Server
  let namedPort: number

  beforeAll(async () => {
    // The verifier answers a name only while the router puts it on the integration path, as an installed `.eth` resolver does.
    routeDomains('eth')
    namedServer = createVerifierServer(named, { get: read, latest: read }, createRunCertificate())
    await new Promise<void>((resolve) => namedServer.listen(0, '127.0.0.1', resolve))
    namedPort = (namedServer.address() as AddressInfo).port
  })
  afterAll(() => { namedServer.close(); routeNothing() })
  beforeEach(() => { reader = ROW_A; viaMounts.clear(); holdReaders(ROW_A) })

  async function visit (headers: Record<string, string> = {}): Promise<Reply> {
    return await new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: namedPort, path: '/narrowed', servername: NAME, rejectUnauthorized: false, headers: { host: NAME, 'sec-fetch-site': 'none', ...headers } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
      })
      req.on('error', reject)
      req.end()
    })
  }

  it('is tagged with the integration it was read through as well as the identity it reported', async () => {
    expect((await visit()).headers['etag']).toBe(`"${ROW_A}/eip155:1:ab@1@v1"`)
  })

  it('keeps the policy its integration narrowed the core\'s with: the 304 carries no policy of its own', async () => {
    const first = await visit()
    const again = await visit({ 'if-none-match': String(first.headers['etag']) })
    expect(again.status).toBe(304)
    expect(again.headers['content-security-policy']).toBeUndefined()
  })

  it('is not answered 304 by a tag another integration gave, though both name the same contract at the same block', async () => {
    const first = await visit()
    reader = ROW_B
    holdReaders(ROW_A, ROW_B)
    const again = await visit({ 'if-none-match': String(first.headers['etag']) })
    expect(again.status).toBe(200)
    expect(again.headers['etag']).toBe(`"${ROW_B}/eip155:1:ab@1@v1"`)
  })

  it('is not served from a mount an integration made once the table holds another as a reader, nor once it holds none, even to a request that carries its tag', async () => {
    const first = await visit()
    holdReaders(ROW_B)
    const another = await visit({ 'if-none-match': String(first.headers['etag']) })
    expect(another.status).not.toBe(304)
    expect(another.text).toContain('now read through another integration')
    holdReaders()
    const none = await visit()
    expect(none.status).not.toBe(200)
    expect(none.text).toContain('now read through another integration')
  })

  it('refuses a service worker, as every page whose bytes nothing checked does', async () => {
    const worker = await visit({ 'service-worker': 'script' })
    expect(worker.status).toBe(403)
  })
})

describe('a request pinned to a version of followed content', () => {
  const pinned = async (asked: string): Promise<number> => (await get({ 'x-orivon-content-root': 'fixproto:hello', 'x-orivon-content-version': asked })).status

  it('is served while the mount stands at that version, and refused once it stands at another', async () => {
    expect(await pinned('v1')).toBe(200)
    expect(await pinned('v2')).toBe(409)
  })

  it('is refused when the mount names no version at all', async () => {
    version = undefined
    mounts.clear()
    expect(await pinned('v1')).toBe(409)
  })
})
