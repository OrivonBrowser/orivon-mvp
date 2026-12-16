import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { SourceHeld } from '../../../resolution/records.js'
import type { MountedSite } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import type { SourceHeldNotice } from '../../protocol.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const HOME = Buffer.from('<h1>home</h1>')
const site: MountedSite = {
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  open: async () => ({ servedPath: '/index.html', size: HOME.length, body: (async function * () { yield HOME })() }),
  ddoc: () => ({ status: 'met', refusals: [] })
}
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
const certificate = createRunCertificate()

describe('the loopback server, for a site held back from a source nothing can check', () => {
  const notices: Array<Omit<SourceHeldNotice, 'type'>> = []
  const mounted: Array<{ host: string, hold: readonly string[] | undefined }> = []
  const getHeldSite = async (host: string, choice?: { readonly holdUnchecked?: readonly string[] }): Promise<SiteRecord> => {
    mounted.push({ host, hold: choice?.holdUnchecked })
    if (choice?.holdUnchecked?.includes('node') === true) {
      if (host === 'resolved.eth') throw new SourceHeld('ipfs-node', 'Fixture names does not prove its answer', undefined, 'Fixture names', true)
      throw new SourceHeld('ipfs-node', 'dRPC does not prove its answer', undefined, 'dRPC')
    }
    if (choice?.holdUnchecked !== undefined) throw new SourceHeld('https', 'the https row is a source Orivon cannot check', 'pick.example.org')
    return { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [] }
  }
  const sites: ServedSites = {
    get: async (host, _partition, _route, _retry, _fresh, choice) => await getHeldSite(host, choice),
    latest: async (host, _partition, _route, _retry, choice) => await getHeldSite(host, choice)
  }
  let heldServer: Server
  let heldPort: number

  beforeAll(async () => {
    routeDomains('eth')
    heldServer = createVerifierServer(registry, sites, certificate, undefined, undefined, undefined, (notice) => { notices.push(notice) })
    await new Promise<void>((resolve) => heldServer.listen(0, '127.0.0.1', resolve))
    heldPort = (heldServer.address() as AddressInfo).port
  })
  afterAll(() => { heldServer.close(); routeNothing() })

  async function getHeld (headers: Record<string, string>, name = 'site.eth'): Promise<{ status: number, headers: Record<string, string | string[] | undefined>, text: string }> {
    return await new Promise((resolve) => {
      const req = request({ host: '127.0.0.1', port: heldPort, path: '/', servername: name, rejectUnauthorized: false, headers: { host: name, ...headers } }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString() }) })
      })
      req.end()
    })
  }

  const HOLD = { 'x-orivon-hold-unchecked': 'https,http' }
  const NAVIGATE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  /** What the shell's own loader fetch (`net.fetch` in main) carries: Chromium marks a request no page started `none`, and calls it no navigation. */
  const LOADER = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' }

  it('serves the holding page, never cached, with Try again, and tells the shell which site, row and server it held', async () => {
    notices.length = 0
    const reply = await getHeld({ ...HOLD, ...NAVIGATE })
    expect(reply.status).toBe(503)
    expect(reply.headers['cache-control']).toBe('no-store')
    expect(reply.text).toContain('Orivon is asking before this site loads from its server')
    expect(reply.text).toContain('<a class="retry" href="">Try again</a>')
    expect(notices).toEqual([{ host: 'site.eth', row: 'https', server: 'pick.example.org', navigation: true }])
  })

  it('serves its own holding page when an Ethereum node that does not prove its answers pointed at the site, and tells the shell which node', async () => {
    notices.length = 0
    const reply = await getHeld({ 'x-orivon-hold-unchecked': 'node', ...NAVIGATE })
    expect(reply.status).toBe(503)
    expect(reply.headers['x-orivon-failure']).toBe('held')
    expect(reply.text).toContain('An Ethereum node you use said where this name points')
    expect(reply.text).not.toContain('Helios')
    expect(reply.text).toContain('<a class="retry" href="">Try again</a>')
    expect(notices).toEqual([{ host: 'site.eth', row: 'ipfs-node', node: 'dRPC', navigation: true }])
  })

  it('serves its own holding page when an installed name resolver that does not prove its answers pointed at the site, and tells the shell it is a resolver', async () => {
    notices.length = 0
    const reply = await getHeld({ 'x-orivon-hold-unchecked': 'node', ...NAVIGATE }, 'resolved.eth')
    expect(reply.status).toBe(503)
    expect(reply.headers['x-orivon-failure']).toBe('held')
    expect(reply.text).toContain('A name resolver you installed said where this name points')
    expect(reply.text).not.toContain('Ethereum node')
    expect(reply.text).not.toContain('Helios')
    expect(notices).toEqual([{ host: 'resolved.eth', row: 'ipfs-node', node: 'Fixture names', resolver: true, navigation: true }])
  })

  it('mounts the site under the transports the shell stamped, so a hold over http alone is not a hold over https', async () => {
    mounted.length = 0
    await getHeld({ 'x-orivon-hold-unchecked': 'http', ...NAVIGATE })
    await getHeld({ 'x-orivon-hold-unchecked': 'https', ...NAVIGATE })
    await getHeld({ ...HOLD, ...NAVIGATE })
    expect(mounted.map((each) => each.hold)).toEqual([['http'], ['https'], ['https', 'http']])
  })

  it('marks the holding page so an app\'s loader shows it as it came, and no other error page', async () => {
    const reply = await getHeld({ ...HOLD, ...NAVIGATE })
    expect(reply.headers['x-orivon-failure']).toBe('held')
    expect(reply.headers['content-security-policy']).toContain("default-src 'none'")
  })

  it('reads the page load an app\'s loader marks for itself, since the browser does not call that request a navigation', async () => {
    notices.length = 0
    await getHeld({ ...HOLD, ...LOADER, 'x-orivon-navigation': '1' })
    await getHeld({ ...HOLD, ...LOADER, 'x-orivon-navigation': 'true' })
    await getHeld({ ...HOLD, ...LOADER })
    expect(notices.map((notice) => notice.navigation)).toEqual([true, false, false])
  })

  it('holds the site in its own partition alone: for its loader and its own worker, never for another site\'s frame or worker, or a request nothing marks', async () => {
    mounted.length = 0
    const own: Array<Record<string, string>> = [LOADER, { 'sec-fetch-site': 'same-origin', 'sec-fetch-dest': 'worker' }, { 'x-orivon-partition': 'https://site.eth' }]
    const foreign: Array<Record<string, string>> = [{ 'x-orivon-partition': 'https://elsewhere.example' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, {}]
    for (const headers of own) expect((await getHeld({ ...HOLD, ...headers })).status, JSON.stringify(headers)).toBe(503)
    expect(mounted.map((each) => each.hold)).toEqual(own.map(() => ['https', 'http']))
    mounted.length = 0
    for (const headers of foreign) expect((await getHeld({ ...HOLD, ...headers })).status, JSON.stringify(headers)).toBe(200)
    expect(mounted.map((each) => each.hold)).toEqual(foreign.map(() => undefined))
  })

  it('offers no source on the holding page', async () => {
    const reply = await getHeld({ ...HOLD, ...NAVIGATE })
    expect(reply.text).not.toContain('load-through')
  })

  it('says a frame inside a page is not a page load, though the page is held all the same', async () => {
    notices.length = 0
    for (const dest of ['iframe', 'frame']) expect((await getHeld({ ...HOLD, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': dest })).status, dest).toBe(503)
    expect(notices.map((notice) => notice.navigation)).toEqual([false, false])
  })

  it('says a file asked for is not a page load', async () => {
    notices.length = 0
    await getHeld({ ...HOLD, 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' })
    expect(notices.map((notice) => notice.navigation)).toEqual([false])
  })

  it('holds only a request that carries the stamp exactly, and tells the shell nothing otherwise', async () => {
    notices.length = 0
    mounted.length = 0
    for (const forged of ['true', '0', '', '1']) expect((await getHeld({ 'x-orivon-hold-unchecked': forged })).status, forged).toBe(200)
    expect((await getHeld({})).status).toBe(200)
    expect(mounted.every((each) => each.hold === undefined)).toBe(true)
    expect(notices).toEqual([])
  })
})
