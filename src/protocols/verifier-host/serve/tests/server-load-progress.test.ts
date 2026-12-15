import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { LoadProgress } from '../../../resolution/progress.js'
import type { LoadStep } from '../../../resolution/progress.js'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer, REDIRECT_FOLLOWED_WITHIN_MS } from '../server.js'
import { MAX_BUFFERED_BYTES } from '../buffer-budget.js'
import { EXPECT_LEAF_HEADER } from '../../../../loader/fetch/content-root.js'
import type { ServedSites, SiteRecord } from '../sites.js'
import { routeDomains, routeNothing } from '../../../tests/name-router.test-helpers.js'
import { NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { rowOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const ROOT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CHUNK = 64 * 1024
const PAGE = Buffer.alloc(3 * CHUNK, 0x61)

const mount = (over: Partial<MountedSite> = {}): MountedSite => ({
  gatherer: 'stub',
  root: { identity: `cid:${ROOT}` },
  pointers: [],
  servedFrom: { source: NODE_ROW_ID, checks: 'verified' },
  open: async (path, range) => ({ servedPath: path === '/' ? '/index.html' : path, size: PAGE.length, body: (async function * () { for (let at = range?.start ?? 0; at < (range === undefined ? PAGE.length : range.end + 1); at += CHUNK) yield PAGE.subarray(at, Math.min(at + CHUNK, range === undefined ? PAGE.length : range.end + 1)) })() }),
  ddoc: () => ({ status: 'met', refusals: [] }),
  ...over
})

/** What a mount that a page load made leaves for the server: the site, and the steps its name and content steps are listed in, still open. */
function loaded (site: MountedSite = mount()): { record: SiteRecord, progress: LoadProgress, seen: LoadStep[][] } {
  const progress = new LoadProgress()
  progress.open({ stage: 'name', by: 'ENS', label: 'Finding where a.eth points' }).done('Found 1 record: IPFS')
  progress.open({ stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content' }).done('verified')
  const seen: LoadStep[][] = []
  progress.onChange(() => { seen.push([...progress.snapshot().steps]) })
  return { record: { site, resolver: 'stub', mountedAt: Date.now(), candidates: [], recordTypes: [], progress }, progress, seen }
}

const records = new Map<string, SiteRecord>()
const sites: ServedSites = {
  get: async (host) => records.get(host) as SiteRecord,
  latest: async (host) => records.get(host) as SiteRecord
}
const nameRecord: NameRecord = { type: 'contenthash', pointer: ipfsContent(ROOT), provenance: { via: 'fixture' } }
const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [nameRecord] }
/** The stub sites answer every read, so the node row's gatherer is never asked: its row is in the registry for the words the page step names the row by. */
const node: DataGatherer = { id: 'stub', supports: () => true, mount: async () => { throw new Error('unused') } }
const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(node)] })])
let server: Server
let port: number

beforeAll(async () => {
  server = createVerifierServer(registry, sites, createRunCertificate())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

async function get (host: string, headers: Record<string, string> = {}, path = '/', method = 'GET'): Promise<number> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, servername: host, rejectUnauthorized: false, headers: { host, ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
      // A connection cut mid-body never ends the response: the client sees it close, after an error it must not leave unhandled.
      res.on('error', () => {})
      res.on('close', () => { resolve(res.statusCode ?? 0) })
    })
    req.on('error', reject)
    req.end()
  })
}

const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const FILE = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'script' }
/** Resolves once the server has ended the load: it does so just after the answer is sent, so a client may see the answer first. */
async function ended (progress: LoadProgress): Promise<LoadProgress> {
  return await new Promise((resolve) => {
    if (progress.snapshot().ended !== undefined) resolve(progress)
    const off = progress.onChange(() => { if (progress.snapshot().ended !== undefined) { off(); resolve(progress) } })
  })
}
const pageStep = (progress: LoadProgress): LoadStep | undefined => progress.snapshot().steps.find((step) => step.stage === 'page')

describe('the page step of a page load, listed by the server', () => {
  it('lists the document\'s own file after the content step, says the bytes it has, and ends the load as loaded', async () => {
    const { record, progress, seen } = loaded()
    records.set('doc.eth', record)
    expect(await get('doc.eth', DOCUMENT)).toBe(200)
    await ended(progress)
    const snapshot = progress.snapshot()
    expect(snapshot.steps.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
    expect(snapshot.steps[2]).toMatchObject({ stage: 'page', by: "Orivon's IPFS node", label: 'Fetching the page', state: 'done', detail: '192 KB' })
    expect(snapshot.ended).toBe('loaded')
    const said = seen.map((steps) => steps.find((step) => step.stage === 'page')?.detail).filter((detail) => detail !== undefined)
    expect(said).toEqual(expect.arrayContaining(['64 KB', '128 KB', '192 KB']))
  })

  it('says how far along the document is while it is read, as a fraction of its size', async () => {
    const { record, progress } = loaded()
    records.set('fraction.eth', record)
    const fractions: Array<number | undefined> = []
    progress.onChange(() => { fractions.push(pageStep(progress)?.fraction) })
    await get('fraction.eth', DOCUMENT)
    await ended(progress)
    expect(fractions.filter((fraction) => fraction !== undefined)).toEqual(expect.arrayContaining([1 / 3, 2 / 3]))
  })

  it('names the path of the document it fetches', async () => {
    const { record, progress } = loaded()
    records.set('path.eth', record)
    await get('path.eth', DOCUMENT, '/docs/page.html?x=1')
    await ended(progress)
    expect(pageStep(progress)?.label).toBe('Fetching /docs/page.html')
  })

  it('ends a document that cannot be read as failed, with the words of why on its step', async () => {
    const { record, progress } = loaded(mount({ open: async () => { throw new ResolutionError('not-found', 'no such file in this site') } }))
    records.set('missing.eth', record)
    expect(await get('missing.eth', DOCUMENT)).toBe(404)
    await ended(progress)
    expect(pageStep(progress)).toMatchObject({ state: 'failed', detail: 'no such file in this site' })
    expect(progress.snapshot().ended).toBe('failed')
  })

  it('ends a body that fails while it is read as failed', async () => {
    const { record, progress } = loaded(mount({ open: async () => ({ servedPath: '/index.html', size: 10, body: (async function * () { yield Buffer.from('abc'); throw new Error('a block did not verify') })() }) }))
    records.set('broken.eth', record)
    await get('broken.eth', DOCUMENT).catch(() => 0)
    await ended(progress)
    expect(pageStep(progress)).toMatchObject({ state: 'failed' })
    expect(progress.snapshot().ended).toBe('failed')
  })

  it('ends a streamed document whose body breaks as failed, with the page step failed: the connection was cut, whatever the status said', async () => {
    const size = MAX_BUFFERED_BYTES + 1
    const streamed = mount({ open: async () => ({ servedPath: '/index.html', size, body: (async function * () { yield PAGE.subarray(0, CHUNK); throw new Error('a block did not verify') })() }) })
    const { record, progress } = loaded(streamed)
    records.set('streamed.eth', record)
    expect(await get('streamed.eth', DOCUMENT)).toBe(200)
    await ended(progress)
    expect(pageStep(progress)).toMatchObject({ state: 'failed', detail: 'Only part of it was sent' })
    expect(progress.snapshot().ended).toBe('failed')
  })

  it('ends a streamed document that was sent whole as loaded', async () => {
    const size = MAX_BUFFERED_BYTES + 1
    const streamed = mount({ open: async () => ({ servedPath: '/index.html', size, body: (async function * () { for (let sent = 0; sent < size; sent += CHUNK) yield PAGE.subarray(0, Math.min(CHUNK, size - sent)) })() }) })
    const { record, progress } = loaded(streamed)
    records.set('whole.eth', record)
    expect(await get('whole.eth', DOCUMENT)).toBe(200)
    await ended(progress)
    expect(pageStep(progress)?.state).toBe('done')
    expect(progress.snapshot().ended).toBe('loaded')
  })

  it.each([
    ['an answer that tells the browser its copy is current', { ...DOCUMENT, 'if-none-match': `"${ROOT}"` }, '/', 304, 'loaded', undefined],
    ['a range the document does not have', { ...DOCUMENT, range: 'bytes=999999-' }, '/', 416, 'failed', 'The range asked for is not in the file'],
    ['a file that is not the one the declared tree names', { ...DOCUMENT, [EXPECT_LEAF_HEADER]: `sha256:${'0'.repeat(64)}` }, '/', 502, 'failed', 'The file is not the one its tree names']
  ] as const)('ends the load by what it answered: %s', async (_what, headers, path, status, outcome, word) => {
    const { record, progress } = loaded()
    records.set('answer.eth', record)
    expect(await get('answer.eth', headers, path)).toBe(status)
    await ended(progress)
    expect(progress.snapshot().ended).toBe(outcome)
    if (word === undefined) expect(pageStep(progress)).toBeUndefined()
    else expect(pageStep(progress)).toMatchObject({ state: 'failed', detail: word })
  })

  it('says the integration could not read the page when a protocol\'s own page answered 502, and keeps the tree\'s word for the verifier\'s 502', async () => {
    const answering = (status: number): MountedSite => mount({ open: async () => ({ servedPath: '/', size: 4, status, body: (async function * () { yield Buffer.from('nope') })() }) })
    const refused = loaded(answering(502))
    records.set('refused.eth', refused.record)
    expect(await get('refused.eth', DOCUMENT)).toBe(502)
    await ended(refused.progress)
    expect(pageStep(refused.progress)).toMatchObject({ state: 'failed', detail: 'The integration could not read this page' })
    expect(refused.progress.snapshot().ended).toBe('failed')
    const mismatched = loaded(answering(200))
    records.set('checked.eth', mismatched.record)
    expect(await get('checked.eth', { ...DOCUMENT, [EXPECT_LEAF_HEADER]: `sha256:${'0'.repeat(64)}` })).toBe(502)
    await ended(mismatched.progress)
    expect(pageStep(mismatched.progress)).toMatchObject({ state: 'failed', detail: 'The file is not the one its tree names' })
  })

  describe('a redirect to a folder that nobody follows', () => {
    afterEach(() => { vi.useRealTimers() })
    const folder = (): ReturnType<typeof loaded> => loaded(mount({ open: async (path) => ({ servedPath: `${path.replace(/\/$/, '')}/index.html`, size: PAGE.length, body: (async function * () { yield PAGE })() }) }))

    it('ends the load as loaded after a few seconds, so a later visit to the kept mount starts a load of its own steps', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { record, progress } = folder()
      records.set('lost.eth', record)
      expect(await get('lost.eth', DOCUMENT, '/blog')).toBe(301)
      vi.advanceTimersByTime(REDIRECT_FOLLOWED_WITHIN_MS - 1)
      expect(progress.snapshot().ended).toBeUndefined()
      vi.advanceTimersByTime(1)
      expect(progress.snapshot().ended).toBe('loaded')
      expect(progress.snapshot().steps.filter((step) => step.stage === 'page').map((step) => step.state)).toEqual(['skipped'])
    })

    it('leaves a load alone when the redirect was followed: its page step was opened since, and the request that opened it ends the load', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { record, progress } = folder()
      records.set('followed.eth', record)
      expect(await get('followed.eth', DOCUMENT, '/blog')).toBe(301)
      const following = progress.open({ stage: 'page', by: "Orivon's IPFS node", label: 'Fetching /blog/' })
      vi.advanceTimersByTime(10 * REDIRECT_FOLLOWED_WITHIN_MS)
      expect(progress.snapshot().ended).toBeUndefined()
      following.done()
    })

    it('holds no timer that would keep the host alive, and none for a redirect that was followed in time', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const { record, progress } = folder()
      records.set('timer.eth', record)
      await get('timer.eth', DOCUMENT, '/blog')
      expect(vi.getTimerCount()).toBe(1)
      vi.advanceTimersByTime(REDIRECT_FOLLOWED_WITHIN_MS)
      expect(vi.getTimerCount()).toBe(0)
      expect(progress.snapshot().ended).toBe('loaded')
    })
  })

  it('ends the load for a HEAD, whose document is not sent', async () => {
    const { record, progress } = loaded()
    records.set('head.eth', record)
    await get('head.eth', DOCUMENT, '/', 'HEAD')
    await ended(progress)
    expect(pageStep(progress)?.state).toBe('done')
    expect(progress.snapshot().ended).toBe('loaded')
  })

  it('leaves the steps alone for every request that is not a page load: a file, a frame, a page load made ahead of time', async () => {
    const { record, progress } = loaded()
    records.set('file.eth', record)
    const before = JSON.stringify(progress.snapshot())
    await get('file.eth', FILE, '/app.js')
    await get('file.eth', { ...DOCUMENT, 'sec-fetch-dest': 'iframe' })
    await get('file.eth', { ...DOCUMENT, 'sec-purpose': 'prefetch' })
    await get('file.eth')
    expect(JSON.stringify(progress.snapshot())).toBe(before)
  })

  it('serves the document whatever the steps do: a list that throws when a step is opened changes nothing', async () => {
    const { record, progress } = loaded()
    const broken = Object.assign(progress, { open: () => { throw new Error('the steps are broken') } })
    records.set('throws.eth', { ...record, progress: broken })
    expect(await get('throws.eth', DOCUMENT)).toBe(200)
    await ended(progress)
    expect(progress.snapshot().ended).toBe('loaded')
  })

  it('settles a step still running when the load ends: the load never ends with a step running', async () => {
    const { record, progress } = loaded()
    progress.open({ stage: 'content', by: 'A web server', label: 'Loading the content' })
    expect(progress.snapshot().steps.filter((step) => step.state === 'running')).toHaveLength(1)
    records.set('settled.eth', record)
    await get('settled.eth', DOCUMENT)
    await ended(progress)
    const { steps } = progress.snapshot()
    expect(steps.filter((step) => step.state === 'running')).toEqual([])
    expect(steps.find((step) => step.by === 'A web server')?.state).toBe('skipped')
    expect(pageStep(progress)?.state).toBe('done')
  })

  it('lists nothing and fails nothing for a mount nobody watches, or for a load whose steps ended already', async () => {
    const { record: unwatched } = loaded()
    records.set('plain.eth', { ...unwatched, progress: undefined } as unknown as SiteRecord)
    expect(await get('plain.eth', DOCUMENT)).toBe(200)

    const { record, progress } = loaded()
    progress.end('loaded')
    records.set('cached.eth', record)
    expect(await get('cached.eth', DOCUMENT)).toBe(200)
    expect(pageStep(progress)).toBeUndefined()
  })
})
