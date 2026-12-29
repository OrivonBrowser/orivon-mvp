import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { fixedSize } from 'ipfs-unixfs-importer/chunker'
import { LoadProgress } from '../../../resolution/progress.js'
import type { StepReport } from '../../../resolution/progress.js'
import type { MountedSite, NameResolver } from '../../../resolution/providers.js'
import type { NameRecord } from '../../../resolution/records.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { createIpfsGatherer } from '../../../../packages/ipfs/library/gatherer.js'
import { memorySequenceStore } from '../../../../packages/ipfs/library/ipns.js'
import { buildDag, fakeGateways } from '../../../../packages/ipfs/library/tests/dag.test-helpers.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const FILE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }
const PAGE = Buffer.alloc(3 * 64 * 1024, 0x61)

/** A directory whose page is three blocks of its own: five blocks to read it, the directory and the page's node among them. */
const dag = await buildDag({ 'index.html': '01234567' + '89abcdef' + 'ghijklmn' }, { chunker: fixedSize({ chunkSize: 8 }) })

const records = new Map<string, SiteRecord>()
const sites: ServedSites = {
  get: async (host) => records.get(host) as SiteRecord,
  latest: async (host) => records.get(host) as SiteRecord
}
const nameRecord: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }
const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [nameRecord] }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [] })])
let server: Server
let port: number

beforeAll(async () => {
  server = createVerifierServer(registry, sites, createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

async function get (host: string, headers: Record<string, string>, path = '/'): Promise<number> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET', servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
      res.on('error', () => {})
      res.on('close', () => { resolve(res.statusCode ?? 0) })
    })
    req.on('error', reject)
    req.end()
  })
}

/** What a mount that a page load made leaves for the server: the site, and the steps before the page's, with every line the page step says kept. */
function loaded (site: MountedSite): { record: SiteRecord, progress: LoadProgress, pageLines: string[] } {
  const progress = new LoadProgress()
  progress.open({ stage: 'name', by: 'ENS', label: 'Finding where a.eth points' }).done('Found 1 record: IPFS')
  progress.open({ stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content' }).done('verified')
  const pageLines: string[] = []
  progress.onChange(() => {
    const detail = progress.snapshot().steps.find((step) => step.stage === 'page')?.detail
    if (detail !== undefined && detail !== pageLines.at(-1)) pageLines.push(detail)
  })
  return { record: { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [], progress }, progress, pageLines }
}

async function ended (progress: LoadProgress): Promise<void> {
  await new Promise<void>((resolve) => {
    if (progress.snapshot().ended !== undefined) resolve()
    const off = progress.onChange(() => { if (progress.snapshot().ended !== undefined) { off(); resolve() } })
  })
}

/** A site that streams a page of 192 KB in three chunks, and hands what `open` is given to `seen`. */
const streaming = (open: (path: string, report: StepReport | undefined) => void): MountedSite => ({
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  servedFrom: { source: 'ipfs-node', checks: 'verified' },
  open: async (path, _range, _signal, report) => {
    open(path, report)
    return { servedPath: path === '/' ? '/index.html' : path, size: PAGE.length, body: (async function * () { for (let at = 0; at < PAGE.length; at += 64 * 1024) yield PAGE.subarray(at, at + 64 * 1024) })() }
  },
  ddoc: () => ({ status: 'met', refusals: [] })
})

describe('what a gatherer says while the document is read, on the page step', () => {
  it('ends the page step on the blocks the gatherer checked, never on the bytes the server sent', async () => {
    expect(dag.blocks.size).toBe(5)
    const gateways = fakeGateways(dag.blocks)
    // The clock never moves: the first block is said at once and the rest as the document's read ends.
    const gatherer = createIpfsGatherer({ fetch: gateways.fetch, gateways: ['https://a.gateway'], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), now: () => 1_000 })
    const mounted = await gatherer.mount('doc.eth', [{ type: 'contenthash', pointer: ipfsContent(dag.root.toString()), provenance: { via: 'fixture' } }], undefined, 'site')
    const { record, progress, pageLines } = loaded({ ...mounted, root: { identity: `cid:${mounted.root.cid}` }, servedFrom: { source: 'ipfs-node', checks: 'verified' } })
    records.set('blocks.eth', record)
    expect(await get('blocks.eth', DOCUMENT)).toBe(200)
    await ended(progress)
    const page = progress.snapshot().steps.find((step) => step.stage === 'page')
    expect(page).toMatchObject({ state: 'done', label: 'Fetching the page' })
    expect(page?.detail).toMatch(/^a\.gateway: .+, 5 blocks checked$/)
    expect(pageLines.length).toBeGreaterThan(0)
    expect(pageLines.every((line) => /^a\.gateway: .+, \d blocks? checked$/.test(line))).toBe(true)
  })

  it('keeps its own line from the gatherer\'s first word on, and the bytes it sent are not written over it', async () => {
    const { record, progress, pageLines } = loaded(streaming((_path, report) => { report?.('stub node: 1 block checked') }))
    records.set('owned.eth', record)
    await get('owned.eth', DOCUMENT)
    await ended(progress)
    expect(pageLines).toEqual(['stub node: 1 block checked'])
    expect(progress.snapshot().steps.find((step) => step.stage === 'page')?.fraction).toBeUndefined()
  })

  it('leaves the bytes the server sent when the gatherer says nothing', async () => {
    const { record, progress, pageLines } = loaded(streaming(() => {}))
    records.set('silent.eth', record)
    await get('silent.eth', DOCUMENT)
    await ended(progress)
    expect(pageLines).toEqual(expect.arrayContaining(['64 KB', '128 KB', '192 KB']))
    expect(progress.snapshot().steps.find((step) => step.stage === 'page')).toMatchObject({ state: 'done', detail: '192 KB' })
  })

  it('hands a report to the page\'s document and to no other file', async () => {
    const asked: Array<{ path: string, reported: boolean }> = []
    const { record } = loaded(streaming((path, report) => { asked.push({ path, reported: report !== undefined }) }))
    records.set('which.eth', record)
    await get('which.eth', FILE, '/app.js')
    await get('which.eth', DOCUMENT, '/docs/page.html')
    expect(asked).toEqual([{ path: '/app.js', reported: false }, { path: '/docs/page.html', reported: true }])
  })
})
