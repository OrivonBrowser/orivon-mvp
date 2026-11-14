// A page of a scheme an integration claims, revalidated by the browser: the 304 never replaces the policy its row narrowed the core's with, and a tag
// one row gave validates nothing another row serves, whatever identity the two share or whenever the scheme's row changed.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import type { MountedSite } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'

const ROW_A = 'p0123456789ab'
const ROW_B = 'pbbbbbbbbbbbb'
const claimOf = (row: string, name: string): SchemeClaim => ({ scheme: 'fixproto', followsNames: false, by: { row, name } })
const BODIES: Record<string, string> = { [ROW_A]: '<script>document.title = "from A"</script>', [ROW_B]: '<p>from B</p>' }
const HOST = 'hello.fixproto.orivon'

/** The path each row was asked to open, by row. */
const opened: Array<{ row: string, path: string }> = []
/** Which row the table's mount belongs to: what `Sites` would hold for the host. */
let mountedBy = ROW_A

function siteOf (row: string): MountedSite {
  const body = new TextEncoder().encode(BODIES[row])
  return {
    gatherer: row,
    servedFrom: { source: row, checks: 'unchecked' },
    root: { identity: 'fixproto:hello' },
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
    expect(first.headers['etag']).toBe(`"${ROW_A}/fixproto:hello"`)
    expect(first.headers['cache-control']).toBe('no-cache')
  })

  it('is not answered 304 by a tag another row gave, though the new row names the same identity', async () => {
    const first = await get()
    changeRowTo(ROW_B)
    const again = await get({ 'if-none-match': String(first.headers['etag']) })
    expect(again.status).toBe(200)
    expect(again.text).toBe(BODIES[ROW_B])
    expect(again.headers['etag']).toBe(`"${ROW_B}/fixproto:hello"`)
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
