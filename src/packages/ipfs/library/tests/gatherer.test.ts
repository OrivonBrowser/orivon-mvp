import { describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256, sha512 } from 'multiformats/hashes/sha2'
import { SourceNotRunning } from '../../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import type { MountedSite } from '../../../../protocols/resolution/providers.js'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { LOCAL_NODE_PARTITION_CONCURRENCY, createIpfsGatherer } from '../gatherer.js'
import { memorySequenceStore } from '../ipns.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import { dnslinkName, ipfsContent, ipnsKey } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const A = 'https://a.gateway'
const B = 'https://b.gateway'
const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()' })

function gatherer (gw = fakeGateways(dag.blocks), txt: Record<string, string> = {}): ReturnType<typeof createIpfsGatherer> {
  return createIpfsGatherer({
    fetch: gw.fetch,
    gateways: [A, B],
    resolveTxt: async (name) => txt[name] === undefined ? [] : [[`dnslink=${txt[name]!}`]],
    ipnsSequences: memorySequenceStore()
  })
}

const onChain = (pointer: NameRecord['pointer']): NameRecord => ({ type: 'contenthash', pointer, provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

async function read (site: Pick<MountedSite, 'open'>, path: string): Promise<string> {
  const file = await site.open(path)
  let text = ''
  for await (const chunk of file.body) text += new TextDecoder().decode(chunk)
  return text
}

describe('the IPFS gatherer', () => {
  it('supports IPFS, IPNS and DNSLink records, and nothing else', () => {
    const g = gatherer()
    expect(g.supports([onChain(ipfsContent(dag.root.toString()))])).toBe(true)
    expect(g.supports([onChain(dnslinkName('a.example'))])).toBe(true)
    expect(g.supports([onChain({ kind: 'unsupported', protocol: 'arweave' })])).toBe(false)
  })

  it('mounts a proven CID, serves its files, and meets DDOC', async () => {
    const site = await gatherer().mount('vitalik.eth', [onChain(ipfsContent(dag.root.toString()))])
    expect(site.root).toEqual({ kind: 'ipfs', cid: dag.root.toString() })
    expect(site.pointers).toHaveLength(1)
    expect(await read(site, '/')).toBe('<h1>site</h1>')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })

  it('serves a root that is one HTML file at /, typed as HTML', async () => {
    const single = await buildDag({ page: '<!doctype html><title>x</title>' }, { wrapWithDirectory: false })
    expect(single.root.code).toBe(0x55)
    const site = await gatherer(fakeGateways(single.blocks)).mount('one.eth', [onChain(ipfsContent(single.root.toString()))])
    const file = await site.open('/')
    expect(file).toMatchObject({ servedPath: '/', contentType: 'text/html; charset=utf-8' })
    expect(await read(site, '/')).toBe('<!doctype html><title>x</title>')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
  })

  it('meets DDOC through a DNSLink too, every byte verified, and records the DNS hop among its pointers', async () => {
    const txt = { '_dnslink.app.example': `/ipfs/${dag.root.toString()}` }
    const site = await gatherer(undefined, txt).mount('uniswap.eth', [onChain(dnslinkName('app.example'))])
    expect(await read(site, '/app.js')).toBe('run()')
    expect(site.ddoc()).toEqual({ status: 'met', refusals: [] })
    expect(site.pointers.at(-1)).toMatchObject({ step: 'dnslink', domain: 'app.example' })
  })

  it('never reads the DNSLink of a domain its lookup refuses, with or without a loading report, so no resolver is asked for the name', async () => {
    const asked: string[] = []
    const resolveTxt = Object.assign(async (name: string): Promise<string[][]> => { asked.push(name); return [[`dnslink=/ipfs/${dag.root.toString()}`]] }, { refuses: (domain: string) => domain.endsWith('.tunnelled') })
    const refusing = createIpfsGatherer({ fetch: fakeGateways(dag.blocks).fetch, gateways: [A, B], resolveTxt, ipnsSequences: memorySequenceStore() })
    const records = [onChain(dnslinkName('shop.tunnelled'))]
    await expect(refusing.mount('shop.eth', records)).rejects.toMatchObject({ failure: 'invalid-name' })
    await expect(refusing.mount('shop.eth', records, undefined, undefined, { report: () => {} })).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked).toEqual([])
  })

  it('still meets DDOC when a gateway lied and another served verified bytes, and names the refusal', async () => {
    const gw = fakeGateways(dag.blocks)
    for (const key of dag.blocks.keys()) gw.tamper(key, [A])
    const site = await gatherer(gw).mount('vitalik.eth', [onChain(ipfsContent(dag.root.toString()))])
    expect(await read(site, '/')).toBe('<h1>site</h1>')
    const report = site.ddoc()
    expect(report.status).toBe('met')
    expect(report.refusals.length).toBeGreaterThan(0)
    expect(report.refusals.every((r) => r.source === A)).toBe(true)
  })

  it('fails DDOC, naming the resource, when no source served it verified', async () => {
    const gw = fakeGateways(dag.blocks)
    const site = await gatherer(gw).mount('vitalik.eth', [onChain(ipfsContent(dag.root.toString()))])
    await read(site, '/')
    for (const key of dag.blocks.keys()) gw.tamper(key)
    await expect(read(site, '/app.js')).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(site.ddoc()).toMatchObject({ status: 'failed', resource: '/app.js' })
  })

  it('does not fail DDOC for a missing path or a gateway that is down', async () => {
    const gw = fakeGateways(dag.blocks)
    const site = await gatherer(gw).mount('vitalik.eth', [onChain(ipfsContent(dag.root.toString()))])
    await expect(read(site, '/missing')).rejects.toMatchObject({ failure: 'not-found' })
    gw.failing.add(A)
    gw.failing.add(B)
    await expect(read(site, '/app.js')).rejects.toMatchObject({ failure: 'unavailable' })
    expect(site.ddoc().status).toBe('met')
  })

  it('lists the typed entries of a folder of the content, and says a path that is not in it is not found', async () => {
    const site = await gatherer().mount('vitalik.eth', [onChain(ipfsContent(dag.root.toString()))])
    const listing = await site.folder?.('/')
    expect(listing?.kind).toBe('folder')
    expect(listing?.entries.map((entry) => [entry.name, entry.kind, entry.size]).sort()).toEqual([['app.js', 'file', 5], ['index.html', 'file', 13]])
    await expect(site.folder?.('/nothing')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('refuses a root CID this build cannot verify', async () => {
    const sha512Root = CID.createV1(0x70, await sha512.digest(new Uint8Array([1]))).toString()
    await expect(gatherer().mount('x.eth', [onChain(ipfsContent(sha512Root))])).rejects.toMatchObject({ failure: 'unsupported', message: expect.stringMatching(/sha2-256/) })
  })
})

describe('the IPFS gatherer told that another row follows', () => {
  const CID_RECORD = onChain(ipfsContent(dag.root.toString()))

  it('fails the mount of a CID nobody serves, so the walk can move on, where it otherwise mounts and fails on the first read', async () => {
    const empty = gatherer(fakeGateways(new Map()))
    await expect(empty.mount('a.eth', [CID_RECORD], undefined, undefined, { fallback: true })).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('root block') })
    await expect(empty.mount('a.eth', [CID_RECORD])).resolves.toBeDefined()
  })

  it('mounts a CID that is served, and reads it without asking for the root again', async () => {
    const site = await gatherer().mount('a.eth', [CID_RECORD], undefined, undefined, { fallback: true })
    expect(await read(site, '/')).toBe('<h1>site</h1>')
  })
})

describe('the IPFS gatherer over a node on this computer', () => {
  const NODE = 'http://127.0.0.1:20123'

  it('names no source of its own: the walk says which row served', async () => {
    const gw = fakeGateways(dag.blocks)
    const records = [onChain(ipfsContent(dag.root.toString()))]
    const viaNode = createIpfsGatherer({ fetch: gw.fetch, gateways: [NODE], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), localNode: true })
    expect((await viaNode.mount('a.eth', records)).servedFrom).toBeUndefined()
    expect((await gatherer(gw).mount('a.eth', records)).servedFrom).toBeUndefined()
  })

  it('names the record a pointer came from, unless it is the contenthash', async () => {
    const gw = fakeGateways(dag.blocks)
    const typed: NameRecord = { type: 'ipfs', key: 'content.ipfs', pointer: ipfsContent(dag.root.toString()), provenance: { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
    expect((await gatherer(gw).mount('a.eth', [typed])).pointers[0]).toMatchObject({ step: 'contenthash', record: 'ipfs' })
    const owner = onChain(ipfsContent(dag.root.toString()))
    expect((await gatherer(gw).mount('a.eth', [owner])).pointers[0]).not.toHaveProperty('record')
  })

  const PATIENT = { waitMs: 30, maxRetries: 2, startByMs: 10_000 }
  const nodeGatherer = (gw: ReturnType<typeof fakeGateways>, blockRetry = PATIENT): ReturnType<typeof createIpfsGatherer> =>
    createIpfsGatherer({ fetch: gw.fetch, gateways: [NODE], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), localNode: true, limits: { blockRetry } })

  it.each([[502, 2], [404, 1]])('asks the node for an IPNS record again when its lookup failed with nobody saying there is none, and not when it said so: %i', async (status, tries) => {
    const key = await generateKeyPair('Ed25519')
    const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
    const record = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${dag.root.toString()}`, 5n, 60 * 60 * 1000))
    const gw = fakeGateways(dag.blocks)
    let asked = 0
    const fetch: typeof gw.fetch = async (url, init) => {
      if (url.includes('/ipns/')) {
        asked += 1
        return asked === 1 ? new Response('no', { status }) : new Response(new Uint8Array(record))
      }
      return await gw.fetch(url, init)
    }
    const mounted = nodeGatherer({ ...gw, fetch } as ReturnType<typeof fakeGateways>).mount('k.eth', [onChain(ipnsKey(name))])
    if (tries === 2) expect((await mounted).root.cid).toBe(dag.root.toString())
    else await expect(mounted).rejects.toMatchObject({ failure: 'unavailable' })
    expect(asked).toBe(tries)
  })

  it('asks the node again after its own wait, and reports it unavailable only once the retries are spent, when the node keeps answering 504', async () => {
    const gw = fakeGateways(dag.blocks)
    gw.failNext(NODE, 504, 10)
    const site = await nodeGatherer(gw).mount('a.eth', [onChain(ipfsContent(dag.root.toString()))])
    await expect(read(site, '/')).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('answered 504') as string })
    expect(gw.requests).toHaveLength(1 + PATIENT.maxRetries)
  })

  it.each([404, 504])('serves a file the node first answered %i for, once the wait has passed, in the same request', async (status) => {
    const gw = fakeGateways(dag.blocks)
    gw.failNext(NODE, status, 1)
    const site = await nodeGatherer(gw).mount('a.eth', [onChain(ipfsContent(dag.root.toString()))])
    const started = Date.now()
    expect(await read(site, '/app.js')).toBe('run()')
    expect(Date.now() - started).toBeGreaterThanOrEqual(PATIENT.waitMs - 5)
    expect(new Set(gw.requests.map((url) => new URL(url).origin))).toEqual(new Set([NODE]))
  })

  /** A patience long enough that a test which waited for it would be seen to. */
  const SLOW_RETRY = { waitMs: 5_000, maxRetries: 2, startByMs: 60_000 }
  /** What a page's `fetch` throws when nothing listens at the node's port: the refusal is named in the cause only. */
  const refused = (): TypeError => new TypeError('Failed to fetch', { cause: new Error('orivon: connection to 127.0.0.1:20123 failed (ECONNREFUSED: the network operation failed)') })
  /** The gateways' fetch with the node's origin refused, so the node is not running and anything else answers as it does. */
  const nodeRefused = (gw: ReturnType<typeof fakeGateways>): ReturnType<typeof fakeGateways> => ({
    ...gw,
    fetch: async (url, init) => {
      if (new URL(url).origin === NODE) { gw.requests.push(url); throw refused() }
      return await gw.fetch(url, init)
    }
  })

  it('ends the node\'s try at once, with no wait and no second pass, when the connection is refused: the node is not running, so the next row is asked', async () => {
    const gw = fakeGateways(dag.blocks)
    const started = Date.now()
    const error = await nodeGatherer(nodeRefused(gw), SLOW_RETRY).mount('a.eth', [onChain(ipfsContent(dag.root.toString()))], undefined, undefined, { fallback: true }).catch((failure: unknown) => failure)
    // The probe of the root block words the failure again, as it does for any source that did not serve it.
    expect(error).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('refused the connection') as string })
    expect(Date.now() - started).toBeLessThan(SLOW_RETRY.waitMs / 2)
    expect(gw.requests).toHaveLength(1)
  })

  it('does not cool the node after a refusal: the next read asks it again at once and fails as quickly', async () => {
    const gw = fakeGateways(dag.blocks)
    const node = nodeGatherer(nodeRefused(gw), SLOW_RETRY)
    const record = [onChain(ipfsContent(dag.root.toString()))]
    const first = await node.mount('a.eth', record, undefined, undefined, { fallback: true }).catch((error: unknown) => error)
    const started = Date.now()
    const second = await node.mount('a.eth', record, undefined, undefined, { fallback: true }).catch((error: unknown) => error)
    expect(first).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('refused the connection') as string })
    expect(second).toMatchObject({ failure: 'unavailable', message: expect.stringContaining('refused the connection') as string })
    // A node cooled by the first refusal would be waited for here, two seconds at least.
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(gw.requests).toHaveLength(2)
  })

  it('keeps its patience for a node that runs and lacks the block: it is asked again after its wait, however many times it answers 404', async () => {
    const gw = fakeGateways(dag.blocks)
    gw.failNext(NODE, 404, 10)
    const site = await nodeGatherer(gw).mount('a.eth', [onChain(ipfsContent(dag.root.toString()))])
    const error = await read(site, '/').catch((failure: unknown) => failure)
    expect(error).toMatchObject({ failure: 'unavailable' })
    expect(error).not.toBeInstanceOf(SourceNotRunning)
    expect(gw.requests).toHaveLength(1 + PATIENT.maxRetries)
  })

  it('ends an IPNS lookup at once when the node refuses the connection and nothing else holds the record', async () => {
    const key = await generateKeyPair('Ed25519')
    const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
    const gw = fakeGateways(dag.blocks)
    const error = await nodeGatherer(nodeRefused(gw), SLOW_RETRY).mount('k.eth', [onChain(ipnsKey(name))]).catch((failure: unknown) => failure)
    expect(error).toBeInstanceOf(SourceNotRunning)
    expect(gw.requests).toHaveLength(1)
  })

  it('stops asking the node the moment the request is no longer wanted', async () => {
    const gw = fakeGateways(dag.blocks)
    gw.failNext(NODE, 404, 10)
    const site = await nodeGatherer(gw, { ...PATIENT, waitMs: 5_000 }).mount('a.eth', [onChain(ipfsContent(dag.root.toString()))])
    const left = new AbortController()
    const opening = site.open('/app.js', undefined, left.signal)
    const settled = expect(opening).rejects.toBeDefined()
    await new Promise((resolve) => setTimeout(resolve, 50))
    left.abort(new Error('the client went away'))
    await settled
    expect(gw.requests).toHaveLength(1)
  })

  it('asks a pool of public gateways no more often for a 404 than before: the patient retry is the node\'s alone', async () => {
    const gw = fakeGateways(dag.blocks)
    gw.missing.add(A)
    gw.missing.add(B)
    const site = await gatherer(gw).mount('a.eth', [onChain(ipfsContent(dag.root.toString()))])
    await expect(read(site, '/')).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gw.requests).toHaveLength(2)
  })

  it('fails a read as unverifiable, and DDOC with it, when the node sends a block that fails its hash', async () => {
    const gw = fakeGateways(dag.blocks)
    const [key] = [...dag.blocks].find(([k]) => CID.parse(k).code === 0x55)!
    gw.tamper(key, [NODE])
    const viaNode = nodeGatherer(gw)
    const site = await viaNode.mount('a.eth', [onChain(ipfsContent(dag.root.toString()))])
    await expect(read(site, '/')).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(site.ddoc()).toMatchObject({ status: 'failed' })
    expect(gw.requests.filter((url) => url.includes(key))).toHaveLength(1)
  })
})

describe('the IPFS gatherer over a node, with each partition holding a share of its slots', () => {
  const NODE = 'http://127.0.0.1:20123'
  const EVIL = 'https://evil.example'
  const VICTIM = 'https://victim.example'
  const rawBlock = async (text: string): Promise<{ cid: string, bytes: Uint8Array }> => {
    const bytes = new TextEncoder().encode(text)
    return { cid: CID.createV1(0x55, await sha256.digest(bytes)).toString(), bytes }
  }
  const rootOf = (cid: string): NameRecord[] => [onChain(ipfsContent(cid))]
  const viaNode = (fetch: ReturnType<typeof fakeGateways>['fetch']): ReturnType<typeof createIpfsGatherer> =>
    createIpfsGatherer({ fetch, gateways: [NODE], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), localNode: true })
  const readAll = async (gatherer: ReturnType<typeof createIpfsGatherer>, cid: string, partition?: string): Promise<string> =>
    await read(await gatherer.mount('a.eth', rootOf(cid), undefined, partition), '/')

  /** A node that answers a block after a moment, and counts how many of its requests are open at once. */
  function slowNode (blocks: Map<string, Uint8Array>, hangOn: ReadonlySet<string> = new Set()): { fetch: ReturnType<typeof fakeGateways>['fetch'], open: () => number, peak: () => number } {
    const gw = fakeGateways(blocks)
    let open = 0
    let peak = 0
    const fetch: typeof gw.fetch = async (url, init) => {
      open++
      peak = Math.max(peak, open)
      try {
        if ([...hangOn].some((cid) => url.includes(cid))) await new Promise<void>((_resolve, reject) => { init.signal.addEventListener('abort', () => { reject(new Error('the caller left')) }, { once: true }) })
        await new Promise((resolve) => setTimeout(resolve, 15))
        return await gw.fetch(url, init)
      } finally {
        open--
      }
    }
    return { fetch, open: () => open, peak: () => peak }
  }

  it('leaves another partition its read at once while one partition\'s lookups for blocks nobody has hold their share', async () => {
    const dead = new Set((await Promise.all(Array.from({ length: 2 * LOCAL_NODE_PARTITION_CONCURRENCY }, async (_, i) => await rawBlock(`nobody has ${String(i)}`)))).map((block) => block.cid))
    const node = slowNode(dag.blocks, dead)
    const gatherer = viaNode(node.fetch)
    const left = new AbortController()
    const evil = [...dead].map(async (cid) => await (await gatherer.mount('x.eth', rootOf(cid), left.signal, EVIL)).open('/', undefined, left.signal))
    await vi.waitFor(() => { expect(node.open()).toBe(LOCAL_NODE_PARTITION_CONCURRENCY) })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(node.open()).toBe(LOCAL_NODE_PARTITION_CONCURRENCY)
    const started = Date.now()
    expect(await read(await gatherer.mount('a.eth', rootOf(dag.root.toString()), undefined, VICTIM), '/app.js')).toBe('run()')
    expect(Date.now() - started).toBeLessThan(2_000)
    left.abort(new Error('the client went away'))
    await Promise.allSettled(evil)
    expect(node.open()).toBe(0)
    expect(node.peak()).toBeLessThanOrEqual(LOCAL_NODE_PARTITION_CONCURRENCY + 1)
  })

  it('stops a partition\'s waiting reads with the caller, and holds none of the share they were queued for', async () => {
    const dead = new Set((await Promise.all(Array.from({ length: LOCAL_NODE_PARTITION_CONCURRENCY + 4 }, async (_, i) => await rawBlock(`nobody has ${String(i)}`)))).map((block) => block.cid))
    const node = slowNode(dag.blocks, dead)
    const gatherer = viaNode(node.fetch)
    const left = new AbortController()
    const evil = [...dead].map(async (cid) => await (await gatherer.mount('x.eth', rootOf(cid), left.signal, EVIL)).open('/', undefined, left.signal))
    await vi.waitFor(() => { expect(node.open()).toBe(LOCAL_NODE_PARTITION_CONCURRENCY) })
    left.abort(new Error('the client went away'))
    await Promise.allSettled(evil)
    expect(node.open()).toBe(0)
    expect(await read(await gatherer.mount('a.eth', rootOf(dag.root.toString()), undefined, EVIL), '/app.js')).toBe('run()')
  })

  it('reads many blocks for a partition alone at the share, all of them, and the mounts with no partition together at one share', async () => {
    const blocks = new Map<string, Uint8Array>()
    for (let i = 0; i < 24; i++) {
      const { cid, bytes } = await rawBlock(`block ${String(i)}`)
      blocks.set(cid, bytes)
    }
    const cids = [...blocks.keys()]
    const held = slowNode(blocks)
    const kept = viaNode(held.fetch)
    const texts = await Promise.all(cids.map(async (cid) => await readAll(kept, cid, VICTIM)))
    expect(texts).toEqual(cids.map((_, i) => `block ${String(i)}`))
    expect(held.peak()).toBe(LOCAL_NODE_PARTITION_CONCURRENCY)

    const free = slowNode(blocks)
    const unkept = viaNode(free.fetch)
    await Promise.all(cids.map(async (cid) => await readAll(unkept, cid)))
    expect(free.peak()).toBe(LOCAL_NODE_PARTITION_CONCURRENCY)
  })
})

describe('the IPFS gatherer over a node that keeps what it fetched, one store for every site', () => {
  const NODE = 'http://127.0.0.1:20123'
  const NAMES = 'https://names.example'
  const HEADER = 'x-orivon-partition'
  const storeKey = { header: HEADER, key: (partition: string) => `key-of-${partition}` }

  /** The requests that reached each source, with the partition header each carried. */
  function recorded () {
    const gw = fakeGateways(dag.blocks)
    const asked: Array<{ url: string, header: string | undefined }> = []
    const fetch: typeof gw.fetch = async (url, init) => {
      asked.push({ url, header: init.headers[HEADER] })
      return await gw.fetch(url, init)
    }
    return { gw, asked, fetch }
  }

  const make = (fetch: ReturnType<typeof fakeGateways>['fetch'], extra: Partial<Parameters<typeof createIpfsGatherer>[0]> = {}) =>
    createIpfsGatherer({ fetch, gateways: [NODE], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), localNode: true, storeKey, ...extra })
  const records = [onChain(ipfsContent(dag.root.toString()))]

  it('sends the key of the mount\'s partition with every read from the node', async () => {
    const { asked, fetch } = recorded()
    const site = await make(fetch).mount('a.eth', records, undefined, 'https://a.eth')
    await read(site, '/')
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((request) => request.header === 'key-of-https://a.eth')).toBe(true)
  })

  it('sends another partition\'s reads under another key, and a mount with no partition none at all', async () => {
    const { asked, fetch } = recorded()
    const gatherer = make(fetch)
    await read(await gatherer.mount('a.eth', records, undefined, 'https://one.eth'), '/')
    await read(await gatherer.mount('a.eth', records, undefined, 'https://two.eth'), '/')
    await read(await gatherer.mount('a.eth', records), '/')
    const headers = new Set(asked.map((request) => request.header))
    expect(headers).toEqual(new Set(['key-of-https://one.eth', 'key-of-https://two.eth', undefined]))
  })

  it('asks the node again for what another partition already fetched, since a partition shares nothing with another', async () => {
    const { asked, fetch } = recorded()
    const gatherer = make(fetch)
    await read(await gatherer.mount('a.eth', records, undefined, 'https://one.eth'), '/')
    const first = asked.length
    await read(await gatherer.mount('a.eth', records, undefined, 'https://two.eth'), '/')
    expect(asked.length).toBe(first * 2)
  })

  it('sends the key to the node and to no other source: a name service never sees it', async () => {
    const key = await generateKeyPair('Ed25519')
    const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
    const record = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${dag.root.toString()}`, 5n, 60 * 60 * 1000))
    const { asked, gw } = recorded()
    const fetch: typeof gw.fetch = async (url, init) => {
      asked.push({ url, header: init.headers[HEADER] })
      if (url.startsWith(`${NAMES}/name/`)) return new Response(JSON.stringify({ record: Buffer.from(record).toString('base64') }))
      return new Response('not found', { status: 404 })
    }
    const gatherer = make(fetch, { ipnsNameServices: [NAMES] })
    await gatherer.mount('k.eth', [onChain(ipnsKey(name))], undefined, 'https://k.eth')
    const toNode = asked.filter((request) => request.url.startsWith(NODE))
    const toNames = asked.filter((request) => request.url.startsWith(NAMES))
    expect(toNode.length).toBeGreaterThan(0)
    expect(toNode.every((request) => request.header === 'key-of-https://k.eth')).toBe(true)
    expect(toNames).toHaveLength(1)
    expect(toNames[0]?.header).toBeUndefined()
  })

  it('asks a name service only while the list says so, read at each lookup', async () => {
    const key = await generateKeyPair('Ed25519')
    const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
    const record = marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${dag.root.toString()}`, 5n, 60 * 60 * 1000))
    let allowed = false
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => {
      asked.push(url)
      if (url.startsWith(`${NAMES}/name/`)) return new Response(JSON.stringify({ record: Buffer.from(record).toString('base64') }))
      return new Response('not found', { status: 404 })
    }
    // No patient retry: the miss is final here, and the test is about which sources are asked, not how long the node is waited on.
    const gatherer = make(fetch as never, { ipnsNameServices: () => allowed ? [NAMES] : [], limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 } } })
    const keyRecord = [onChain(ipnsKey(name))]
    await expect(gatherer.mount('k.eth', keyRecord, undefined, 'https://k.eth')).rejects.toMatchObject({ failure: 'unavailable' })
    expect(asked.some((url) => url.startsWith(NAMES))).toBe(false)
    allowed = true
    await gatherer.mount('k.eth', keyRecord, undefined, 'https://k.eth')
    expect(asked.some((url) => url.startsWith(NAMES))).toBe(true)
  })
})
