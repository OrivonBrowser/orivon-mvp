// What a page's fetch of a record by its address reads through the host: one file of the content the record names, through the person's rows
// for its type, in a partition of the principal's own. IPFS and Swarm content is checked block by block, content that an installed source
// that runs as a page loads is checked against the identity the page supplied, and nothing is fetched for a record that is not content.

import { request } from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../../packages/ipfs/library/tests/dag.test-helpers.js'
import { fakeSwarm } from '../../../packages/swarm/library/tests/swarm.test-helpers.js'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { DEFAULT_LOAD_ORDER, moveRow, setMode } from '../../resolution/load-order.js'
import type { LoadRow } from '../../resolution/load-order.js'
import { partitionStoreKey } from '../partition-key.js'
import type { FromHost, GatherSource, HostConfig, HostReplies } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS, ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, ipfsOrder, ipfsRowSources, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../../packages/swarm/integration/declaration.js'
import { swarmWorld } from '../../../packages/swarm/reader/tests/host-world.test-helpers.js'
import type { SchemeRowSource } from '../scheme-row-source.js'
import type { Fetch } from '../../gateways/gateways.js'
import { withIpfsRows } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const NODE_SALT = 'ab'.repeat(32)
/** The waits the IPFS reader's gatherers give up after: a node that cannot serve is found out at once. */
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 20_000 }
const ROW = 'https://arweave.example#arw-source'
const OTHER_ROW = 'https://second.example#arw-second'
const SOURCE: GatherSource = { row: ROW, record: 'arw', name: 'Arweave example' }
const SECOND: GatherSource = { row: OTHER_ROW, record: 'arw', name: 'Second example' }
const SALT = '00112233'
const TXID = 'A'.repeat(43)
const OTHER = 'B'.repeat(43)
const PARTITION = 'code:https://app.example'
const PARTY = 'fetch for app.example'
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

const file = await buildDag({ 'a.txt': 'hello' }, { wrapWithDirectory: false })
const folder = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee', 'big.bin': new Uint8Array(2000).fill(7) })
const blocks = new Map([...file.blocks, ...folder.blocks])

const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

type Message = Extract<FromHost, { type: 'gather-call' }>
type Reply = HostReplies['record-fetch']

/** What an installed source holds, by the transaction id it was asked for, and what it says it loaded. */
interface Holding {
  readonly files: Readonly<Record<string, Record<string, string>>>
  /** The content type the source gives a path, by path. */
  readonly types?: Readonly<Record<string, string>>
  /** What the source reports as the identity of what it loaded; absent: the identity it was asked for. `null`: none. */
  readonly identity?: (asked: string) => string | null
  /** A source that never answers a read made in the space of the page's principal. */
  readonly hangs?: boolean
  /** Values whose mount the source never answers. */
  readonly silent?: readonly string[]
}

const isHolding = (held: Holding | Readonly<Record<string, Holding>>): held is Holding => 'files' in held

/** The order of a person who chose the gateways as their IPFS source: the package's node row Off and its gateways row as given. */
const gatewaysChosen = (mode: 'on' | 'ask' = 'on'): readonly LoadRow[] => ipfsOrder('off', mode)

/** Main says per row whether its reader reaches a program on this computer: the package's node row does, its gateways row reads the network alone. */
const nodeFlagged = (source: SchemeRowSource): SchemeRowSource => source.row === NODE_ROW_ID ? { ...source, reachesNode: true } : source

/** Main says per row whether its reader checks the content against the identity it reports: the Swarm row does, as the declaration names its record type as the protocol's identity. */
const swarmChecked = (source: SchemeRowSource): SchemeRowSource => source.record === SWARM_RECORD && SWARM_PROTOCOL_DECLARATION.identity === SWARM_RECORD ? { ...source, checksIdentity: true } : source

const orderWith = (...rows: LoadRow[]): readonly LoadRow[] => [...withIpfsRows(DEFAULT_LOAD_ORDER, 'gateways'), ...rows]

function config (over: Partial<HostConfig> = {}): HostConfig {
  return {
    port: 0, namePaths: ETH_PATHS, nameResolvers: ETH_ROWS, ccipDirect: false, dnsOverHttps: ['https://dns.example/q'],     loadOrder: orderWith({ id: ROW, mode: 'on' }),
    gather: { sources: [SOURCE], partitionSalt: SALT },
    ...over
  }
}

interface World {
  readonly host: RunningHost
  readonly calls: Message[]
  readonly posted: FromHost[]
  readonly gw: ReturnType<typeof fakeGateways>
  readonly chunks: Map<string, Uint8Array>
  /** Every address the host fetched or resolved. */
  readonly reached: string[]
  /** Each request the host made, with the store key it named in the header of its partition. */
  readonly requests: Array<{ readonly url: string, readonly key: string | undefined }>
}

/** A host whose sources are answered from `held`, the way main answers them (`answers` by row, the first source's for a row it does not list). */
async function started (over: Partial<HostConfig> = {}, held: Holding | Readonly<Record<string, Holding>> = { files: { [TXID]: { '/index.html': '<h1>from the source</h1>', '/doc.txt': 'the document' } } }, ipfsRows?: readonly LoadRow[], readerCounts: (row: string) => Promise<boolean> = async () => true, swarmReads = false): Promise<World & { readonly reader?: ReturnType<typeof ipfsWorld> }> {
  const calls: Message[] = []
  const posted: FromHost[] = []
  const reached: string[] = []
  const requests: Array<{ url: string, key: string | undefined }> = []
  const gw = fakeGateways(blocks)
  const chunks = new Map<string, Uint8Array>()
  const swarm = fakeSwarm(chunks)
  const byRow: Readonly<Record<string, Holding>> = isHolding(held) ? { [ROW]: held, [OTHER_ROW]: held } : held
  const mounted = new Map<string, string>()
  let host: RunningHost | undefined
  const answer = (message: Message): unknown => {
    const holding = byRow[message.row] ?? Object.values(byRow)[0] as Holding
    const { call } = message
    if (call.fn === 'mount') {
      mounted.set(`${message.row}\nm1`, call.value)
      const reported = holding.identity === undefined ? `arw:${call.value}` : holding.identity(call.value)
      return { mountId: 'm1', identity: reported, pointers: [], ddoc: { status: 'met', refusals: [] } }
    }
    if (call.fn === 'report') return { status: 'met', refusals: [] }
    const files = holding.files[mounted.get(`${message.row}\n${call.mountId}`) ?? ''] ?? {}
    const wanted = call.path.endsWith('/') ? `${call.path}index.html` : call.path
    const body = files[wanted]
    if (body === undefined) return { found: false, bytes: new Uint8Array(0) }
    const bytes = new TextEncoder().encode(body)
    const typed = holding.types?.[wanted]
    return { found: true, servedPath: wanted, size: bytes.length, ...(typed !== undefined && { contentType: typed }), bytes: bytes.subarray(call.offset, call.offset + call.length) }
  }
  const fetch: HostDeps['fetch'] = async (url, init) => {
    reached.push(url)
    requests.push({ url, key: (init?.headers as Record<string, string> | undefined)?.['x-orivon-partition'] })
    const rest = { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }
    return await gw.fetch(url, rest)
  }
  // IPFS is read by the package's reader, over this same fetch, in the order the person has (the arweave rows after it).
  const reader = ipfsRows === undefined ? undefined : ipfsWorld({ fetch: fetch as Fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, [...ipfsRows, { id: ROW, mode: 'on' }])
  // Swarm is read by its package's reader over the node the spec fakes (`swarmReads`), and no IPFS reader stands beside it: each answers every call the host posts to the integration channel. A page's read walks Swarm
  // only through a row that reaches the node (`codeOrderOf`), which the package's declaration does.
  const swarmReader = ipfsRows === undefined && swarmReads ? swarmWorld({ feedIndexes: { highest: () => undefined, record: () => {} }, fetch: async (url, init) => await swarm.fetch(url, init) }, true) : undefined
  const active = reader ?? swarmReader
  const deps: HostDeps = {
    fetch,
    resolveHost: async (name) => { reached.push(`resolve ${name}`); return ['93.184.216.34'] },
    post: (active?.post ?? ((forward) => forward ?? (() => {})))((message) => {
      posted.push(message)
      if (message.type !== 'gather-call') return
      calls.push(message)
      if (message.call.fn === 'mount' && byRow[message.row]?.silent?.includes(message.call.value) === true) return
      if (message.call.fn === 'read' && byRow[message.row]?.hangs === true && message.partition === partitionStoreKey(SALT, PARTITION)) return
      queueMicrotask(() => { host?.gatherReply({ type: 'gather-reply', id: message.id, ok: true, value: answer(message) }) })
    }),
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    readerCounts,
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  host = await startHost(config({ ...(active === undefined ? {} : { ...active.config, ...(active.config.protocolRows !== undefined && { protocolRows: active.config.protocolRows.map((source) => swarmChecked(nodeFlagged(source))) }) }), ...(active === undefined ? {} : { protocolPartitionSalt: NODE_SALT }), ...over }), deps)
  active?.attach(host)
  running.push(host)
  return { host, calls, posted, gw, chunks, reached, requests, ...(reader === undefined ? {} : { reader }) }
}

async function pageOf (port: number, path: string, headers: Record<string, string>): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, servername: 'fixture.eth', rejectUnauthorized: false, headers: { host: 'fixture.eth', 'x-orivon-partition': 'https://fixture.eth', ...headers } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

interface Fields { recordType?: 'ipfs' | 'bzz' | 'arw' | 'magnet' | 'https', value?: string, path?: string, partition?: string, party?: string, maxBytes?: number, route?: 'nym' | 'socks5' }

async function fetchOf (host: RunningHost, fields: Fields): Promise<Reply> {
  return await host.answer({
    kind: 'record-fetch',
    recordType: (fields.recordType ?? 'arw') as 'arw',
    value: fields.value ?? TXID,
    ...(fields.path !== undefined && { path: fields.path }),
    partition: fields.partition ?? PARTITION,
    party: fields.party ?? PARTY,
    maxBytes: fields.maxBytes ?? 1024,
    ...(fields.route !== undefined && { route: fields.route })
  }) as Reply
}

function failure (reply: Reply): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('a fetch of IPFS content by its content id', () => {
  it('returns the bytes of a file of the content, or of a root that is itself a file, with the identity the page named and nothing about the source', async () => {
    const { host, reached } = await started({}, undefined, gatewaysChosen())
    const inFolder = await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' })
    expect(inFolder.ok && text(inFolder.bytes)).toBe('bee')
    expect(inFolder.ok && inFolder.identity).toBe(`cid:${folder.root.toString()}`)
    const alone = await fetchOf(host, { recordType: 'ipfs', value: file.root.toString() })
    expect(alone.ok && text(alone.bytes)).toBe('hello')
    for (const reply of [inFolder, alone]) expect(Object.keys(reply).filter((key) => !['ok', 'bytes', 'identity', 'contentType', 'servedBy', 'checkedBy'].includes(key))).toEqual([])
    // Nothing is looked up that the page chose: no name is resolved, no DNS record asked, only the gateway is read.
    expect(reached.filter((url) => !url.startsWith(`${GATEWAY}/`))).toEqual([])
  })

  it('refuses a block that fails its hash, a file past the limit, a folder and a missing path', async () => {
    const { host, gw } = await started({}, undefined, gatewaysChosen())
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'big.bin', maxBytes: 1000 }))).toMatchObject({ failure: 'limit' })
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString() }))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('folder') })
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'nothing.txt' }))).toMatchObject({ failure: 'not-found' })
    gw.tamper(file.root.toString())
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: file.root.toString() }))).toMatchObject({ failure: 'unverifiable' })
  })

  it('reads in the principal\'s own partition, so no website\'s page finds the content warm', async () => {
    const { host } = await started({}, undefined, gatewaysChosen())
    expect((await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' })).ok).toBe(true)
    const name = `${folder.root.toString()}.ipfs.orivon`
    expect(await host.answer({ kind: 'provenance', host: name, partition: `https://${name}` })).toBeNull()
  })

  it('reads a CID a website loaded through the node again under the page\'s own store key, never the website\'s', async () => {
    const siteKey = partitionStoreKey(NODE_SALT, 'https://fixture.eth')
    const pageKey = partitionStoreKey(NODE_SALT, PARTITION)
    const { host, requests, reader } = await started({ fixtures: { 'fixture.eth': `ipfs://${folder.root.toString()}` } }, undefined, ipfsOrder('on', 'ask'))
    expect(await pageOf(host.port, '/docs/b.txt', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toEqual({ status: 200, body: 'bee' })
    const nodeRequests = (): typeof requests => requests.filter((made) => made.url.startsWith(`${NODE}/`))
    const forSite = nodeRequests().length
    expect(forSite).toBeGreaterThan(0)
    expect(reader?.mounts).toEqual([siteKey])
    const reply = await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('bee')
    expect(nodeRequests().length).toBeGreaterThan(forSite)
    expect(reader?.mounts).toEqual([siteKey, pageKey])
    expect(requests.filter((made) => made.url.startsWith(GATEWAY))).toEqual([])
  })

  it('never reads a public gateway when the person\'s node is their IPFS source, whatever the node does', async () => {
    const { host, gw } = await started({}, undefined, ipfsOrder('on', 'on'))
    gw.missing.add(NODE)
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(gw.requests.some((url) => url.startsWith(`${NODE}/`))).toBe(true)
    expect(gw.requests.filter((url) => url.startsWith(`${GATEWAY}/`))).toEqual([])
  })

  it('reads the gateways as the person set them when they chose gateways, and not a gateway they left on Ask', async () => {
    const on = await started({}, undefined, gatewaysChosen())
    expect((await fetchOf(on.host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' })).ok).toBe(true)
    const asked = await started({}, undefined, gatewaysChosen('ask'))
    expect(failure(await fetchOf(asked.host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(asked.gw.requests.filter((url) => url.startsWith(`${GATEWAY}/`))).toEqual([])
    expect(asked.posted.filter((message) => message.type === 'source-held')).toEqual([])
  })

  it('takes no reader\'s word for IPFS content unless its protocol declares the record type as its identity: a row that says nothing of it is a failed row', async () => {
    const unsaid = ipfsRowSources().map(({ checksIdentity: _said, ...row }) => row)
    const { host } = await started({ protocolRows: unsaid }, undefined, gatewaysChosen())
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('vouched for no identity') })
  })
})

describe('a fetch of Swarm content by its reference', () => {
  it('returns the bytes of a file under a reference given as hex or as a content id, every chunk checked', async () => {
    const { host, chunks } = await started({}, undefined, undefined, undefined, true)
    const reference = buildSite({ 'index.html': '<h1>on swarm</h1>', 'docs/b.txt': 'bee' }, chunks)
    for (const form of [reference, referenceCid(reference)]) {
      const reply = await fetchOf(host, { recordType: 'bzz', value: form, path: 'docs/b.txt' })
      expect(reply.ok && text(reply.bytes)).toBe('bee')
      expect(reply.ok && reply.identity).toBe(`cid:${referenceCid(reference)}`)
    }
  })
})

describe('a fetch through a source that runs as a page', () => {
  it('returns the bytes the source read, with the identity the page named, and asks the source in the principal\'s own space and for the page', async () => {
    const { host, calls } = await started()
    const reply = await fetchOf(host, { path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
    expect(reply.ok && reply.identity).toBe(`arw:${TXID}`)
    expect(reply.ok && Object.keys(reply).sort()).toEqual(expect.arrayContaining(['bytes', 'identity', 'ok']))
    expect(reply.ok && reply.servedBy).toBe('Arweave example')
    // The word of the source that ran as a page is the only check of what it read, so the reply names its row for main to ask how it is rated.
    expect(reply.ok && reply.checkedBy).toBe(ROW)
    expect(calls[0]).toMatchObject({ row: ROW, onBehalfOf: PARTY, call: { fn: 'mount', recordType: 'arw', value: TXID } })
    const key = partitionStoreKey(SALT, PARTITION)
    expect(calls.every((call) => call.partition === key && call.onBehalfOf === PARTY)).toBe(true)
    // The source is never told which site asked: not the partition, not the origin, not a load.
    expect(JSON.stringify(calls.map((call) => call.call))).not.toMatch(/app\.example|load of|code:/)
  })

  it('reads the content fresh in the principal\'s own space, never from the mount or the key of a website that loaded the same record', async () => {
    const { host, calls } = await started({ fixtures: { 'arw.eth': { 'content.arw': `ar://${TXID}` } } })
    const siteKey = partitionStoreKey(SALT, 'https://arw.eth')
    const site = await host.answer({ kind: 'mount', host: 'arw.eth', partition: 'https://arw.eth' })
    expect(site).toMatchObject({ source: { id: ROW } })
    expect(calls.filter((call) => call.call.fn === 'mount' && call.partition === siteKey)).toHaveLength(1)
    const before = calls.length
    const reply = await fetchOf(host, { path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
    const added = calls.slice(before)
    expect(added.filter((call) => call.call.fn === 'mount')).toHaveLength(1)
    expect(added.some((call) => call.call.fn === 'read')).toBe(true)
    expect(added.every((call) => call.partition === partitionStoreKey(SALT, PARTITION) && call.partition !== siteKey)).toBe(true)
  })

  it('refuses a source that says it loaded other content, and the next row serves', async () => {
    const files = { [TXID]: { '/doc.txt': 'the document' } }
    const { host, calls } = await started({ gather: { sources: [SOURCE, SECOND], partitionSalt: SALT }, loadOrder: orderWith({ id: ROW, mode: 'on' }, { id: OTHER_ROW, mode: 'on' }) }, {
      [ROW]: { files, identity: () => `arw:${OTHER}` },
      [OTHER_ROW]: { files }
    })
    const reply = await fetchOf(host, { path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
    expect(calls.filter((call) => call.call.fn === 'mount').map((call) => call.row)).toEqual([ROW, OTHER_ROW])
    expect(calls.filter((call) => call.row === ROW && call.call.fn === 'read')).toEqual([])
  })

  it('answers nothing, and says the source lied, when the only source does', async () => {
    const { host } = await started({}, { files: { [TXID]: { '/doc.txt': 'the document' } }, identity: () => `arw:${OTHER}` })
    expect(failure(await fetchOf(host, { path: '/doc.txt' }))).toMatchObject({ failure: 'unverifiable' })
  })

  it('does not take the word of a source that vouches for no identity, and goes on to the next row', async () => {
    const files = { [TXID]: { '/doc.txt': 'the document' } }
    const rows = { gather: { sources: [SOURCE, SECOND], partitionSalt: SALT }, loadOrder: orderWith({ id: ROW, mode: 'on' }, { id: OTHER_ROW, mode: 'on' }) }
    const alone = await started({}, { files, identity: () => null })
    expect(failure(await fetchOf(alone.host, { path: '/doc.txt' }))).toMatchObject({ failure: 'unavailable' })
    const second = await started(rows, { [ROW]: { files, identity: () => null }, [OTHER_ROW]: { files } })
    const reply = await fetchOf(second.host, { path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
    expect(second.calls.filter((call) => call.call.fn === 'mount').map((call) => call.row)).toEqual([ROW, OTHER_ROW])
  })

  it('passes over a row whose reader the providers rate too low to count, inside the walk, and the next row that checks the content serves', async () => {
    const files = { [TXID]: { '/doc.txt': 'the document' } }
    const rows = { gather: { sources: [SOURCE, SECOND], partitionSalt: SALT }, loadOrder: orderWith({ id: ROW, mode: 'on' }, { id: OTHER_ROW, mode: 'on' }) }
    const asked: string[] = []
    const { host, calls } = await started(rows, { [ROW]: { files }, [OTHER_ROW]: { files } }, undefined, async (row) => { asked.push(row); return row !== ROW })
    const reply = await fetchOf(host, { path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
    expect(reply.ok && reply.checkedBy).toBe(OTHER_ROW)
    expect(asked).toEqual([ROW, OTHER_ROW])
    expect(calls.filter((call) => call.call.fn === 'mount').map((call) => call.row)).toEqual([ROW, OTHER_ROW])
  })

  it('answers nothing when no row\'s reader counts, as it does when no row checked the content', async () => {
    const { host } = await started({}, undefined, undefined, async () => false)
    expect(failure(await fetchOf(host, { path: '/doc.txt' }))).toMatchObject({ failure: 'unavailable' })
  })

  it('asks how the reader of IPFS content is rated as it asks of any installed reader, and answers nothing when it does not count', async () => {
    const asked: string[] = []
    const { host } = await started({}, undefined, gatewaysChosen(), async (row) => { asked.push(row); return false })
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(asked.length).toBeGreaterThan(0)
  })

  it('does not ask a row the person turned Off, and does not offer one set to Ask', async () => {
    const off = await started({ loadOrder: orderWith({ id: ROW, mode: 'off' }) })
    expect(failure(await fetchOf(off.host, { path: '/doc.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(off.calls).toEqual([])
    const ask = await started({ loadOrder: orderWith({ id: ROW, mode: 'ask' }) })
    expect(failure(await fetchOf(ask.host, { path: '/doc.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(ask.calls).toEqual([])
    expect(ask.posted.filter((message) => message.type === 'source-held')).toEqual([])
  })

  it('returns the content type of a path that has no extension, when the source gave one, and leaves it out otherwise', async () => {
    const files = { [TXID]: { '/index.html': '<h1>from the source</h1>', '/doc.txt': 'the document', '/readme': 'plain words', '/blob': 'opaque' } }
    const { host } = await started({}, { files, types: { '/readme': 'text/plain; charset=utf-8', '/blob': 'application/x-unknown' } })
    const typed = await fetchOf(host, { path: '/readme' })
    expect(typed.ok && typed.contentType).toBe('text/plain; charset=utf-8')
    // A type outside the few a static site needs is the source's word for nothing: it is served as bytes.
    const unknown = await fetchOf(host, { path: '/blob' })
    expect(unknown.ok && unknown.contentType).toBe('application/octet-stream')
    const named = await fetchOf(host, { path: '/doc.txt' })
    expect(named.ok && 'contentType' in named).toBe(false)
    const page = await fetchOf(host, { path: '/' })
    expect(page.ok && text(page.bytes)).toBe('<h1>from the source</h1>')
  })

  it('reads a website in a tunnel\'s profile through that tunnel\'s rows, which refuse a source outside the tunnel', async () => {
    const refused = await started()
    expect(failure(await fetchOf(refused.host, { path: '/doc.txt', route: 'nym' }))).toMatchObject({ failure: 'unavailable' })
    expect(refused.calls).toEqual([])
    const allowed = await started({ tunnelSitesReadIntegrations: { nym: true } })
    const reply = await fetchOf(allowed.host, { path: '/doc.txt', route: 'nym' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
  })

  it('hands a torrent source the info-hash and nothing of the link\'s trackers, and takes the identity it reports', async () => {
    const HASH = 'ab'.repeat(20)
    const TORRENT: GatherSource = { row: ROW, record: 'magnet', name: 'Torrent example' }
    const { host, calls } = await started({ gather: { sources: [TORRENT], partitionSalt: SALT } }, { files: { [`btih:${HASH}`]: { '/doc.txt': 'the document' } }, identity: (asked) => asked })
    const reply = await fetchOf(host, { recordType: 'magnet', value: `magnet:?xt=urn:btih:${HASH.toUpperCase()}&tr=https%3A%2F%2Ft.example&ws=https%3A%2F%2Fw.example`, path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('the document')
    expect(reply.ok && reply.identity).toBe(`btih:${HASH}`)
    expect(calls[0]).toMatchObject({ row: ROW, call: { fn: 'mount', recordType: 'magnet', value: `btih:${HASH}` } })
    expect(JSON.stringify(calls.map((call) => call.call))).not.toMatch(/t\.example|w\.example|tr=|ws=/)
    const bare = await fetchOf(host, { recordType: 'magnet', value: HASH, path: '/doc.txt' })
    expect(bare.ok && bare.identity).toBe(`btih:${HASH}`)
  })

  it('refuses a source\'s file past the limit', async () => {
    const { host } = await started()
    expect(failure(await fetchOf(host, { path: '/doc.txt', maxBytes: 5 }))).toMatchObject({ failure: 'limit' })
  })
})

describe('a page that holds many reads', () => {
  it('holds a few of the source\'s slots and leaves a load of a site through the same row able to go on', async () => {
    const { host, calls } = await started({ fixtures: { 'arw.eth': { 'content.arw': `ar://${OTHER}` } } }, { files: { [TXID]: { '/doc.txt': 'x' }, [OTHER]: { '/index.html': 'the site' } }, hangs: true })
    const hang = new AbortController()
    const held = Array.from({ length: 16 }, async () => await host.answer({ kind: 'record-fetch', recordType: 'arw', value: TXID, path: '/doc.txt', partition: PARTITION, party: PARTY, maxBytes: 1024 }, hang.signal).catch(() => undefined))
    const reads = (): number => calls.filter((call) => call.call.fn === 'read').length
    await vi.waitFor(() => { expect(reads()).toBe(2) })
    // Nothing answers the reads: the page has two of them out and the other fourteen wait for the host to start them.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(reads()).toBe(2)
    const site = await host.answer({ kind: 'mount', host: 'arw.eth', partition: 'https://arw.eth' })
    expect(site).toMatchObject({ source: { id: ROW } })
    hang.abort()
    await Promise.all(held)
  })
})

describe('a read the page gave up on while its content was being found', () => {
  it('frees its place at once, so the next read starts', { timeout: 5000 }, async () => {
    const third = 'C'.repeat(43)
    const silent = [TXID, OTHER]
    const { host, calls } = await started({}, { files: { [third]: { '/doc.txt': 'served' } }, silent })
    const gone = new AbortController()
    const held = silent.map(async (value) => await host.answer({ kind: 'record-fetch', recordType: 'arw', value, path: '/doc.txt', partition: PARTITION, party: PARTY, maxBytes: 1024 }, gone.signal).catch(() => undefined))
    await vi.waitFor(() => { expect(calls.filter((call) => call.call.fn === 'mount')).toHaveLength(2) })
    gone.abort()
    await Promise.all(held)
    const reply = await fetchOf(host, { value: third, path: '/doc.txt' })
    expect(reply.ok && text(reply.bytes)).toBe('served')
  })
})

describe('a fetch of a record that is not content', () => {
  it.each([
    ['an IPNS name', { recordType: 'ipfs' as const, value: `/ipns/${folder.root.toString()}` }],
    ['a DNSLink domain', { recordType: 'ipfs' as const, value: 'docs.example.com' }],
    ['a Swarm feed', { recordType: 'bzz' as const, value: `${'ab'.repeat(20)}/${'cd'.repeat(32)}` }],
    ['a web server', { recordType: 'https' as const, value: 'https://example.com/' }],
    ['a transaction id that is not one', { recordType: 'arw' as const, value: 'not a transaction id' }],
    ['a torrent that is no info-hash', { recordType: 'magnet' as const, value: 'magnet:?dn=a-name' }]
  ])('refuses %s and fetches and resolves nothing', async (_what, fields) => {
    const { host, calls, reached } = await started()
    expect(failure(await fetchOf(host, fields))).toMatchObject({ failure: 'refused' })
    expect(reached).toEqual([])
    expect(calls).toEqual([])
  })

  it.each([
    ['a partition a website could be in', { partition: 'https://app.example' }],
    ['a partition that is not a principal\'s', { partition: 'code:' }],
    ['a path that leaves the content', { path: 'docs/../a.txt' }],
    ['no room for a byte', { maxBytes: 0 }],
    ['a party that is no page\'s', { party: 'load of app.example' }],
    ['a party with a character a progress line cannot hold', { party: 'fetch for App.Example/..' }]
  ])('refuses %s', async (_what, fields) => {
    const { host, calls, reached } = await started()
    expect(failure(await fetchOf(host, fields))).toMatchObject({ failure: 'refused' })
    expect(reached).toEqual([])
    expect(calls).toEqual([])
  })
})

describe('the person\'s yes to a load of a site', () => {
  const PRESS = { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' }
  const offerOf = (body: string): string => /class="retry" id="load-through-[^"]*" href="([^"]+)"/.exec(body)?.[1]?.replaceAll('&#38;', '&') ?? ''

  it('is not used up, or used, by a page\'s fetch of the same content: the gateways stay unread for the page', async () => {
    const { host, gw } = await started({ fixtures: { 'fixture.eth': `ipfs://${folder.root.toString()}` } }, undefined, ipfsOrder('on', 'ask'))
    gw.missing.add(NODE)
    const gatewayReads = (): string[] => gw.requests.filter((url) => url.startsWith(`${GATEWAY}/`))
    const refused = await pageOf(host.port, '/docs/b.txt', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })
    const href = offerOf(refused.body)
    expect(href).toMatch(/^\/\.orivon\/load-through\?source=[^&]+&token=/)
    expect(decodeURIComponent(/source=([^&]+)/.exec(href)?.[1] ?? '')).toBe(GATEWAYS_ROW_ID)
    expect(await pageOf(host.port, href, { ...PRESS })).toMatchObject({ status: 303 })
    // The site has the person's yes, not yet used; the page's fetch asks the node, which cannot serve, and reaches no gateway.
    const nodeReads = gw.requests.filter((url) => url.startsWith(`${NODE}/`)).length
    expect(failure(await fetchOf(host, { recordType: 'ipfs', value: folder.root.toString(), path: 'docs/b.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(gw.requests.filter((url) => url.startsWith(`${NODE}/`)).length).toBeGreaterThan(nodeReads)
    expect(gatewayReads()).toEqual([])
    // The yes is still the site's: its own load takes it.
    expect(await pageOf(host.port, '/docs/b.txt', { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).toEqual({ status: 200, body: 'bee' })
    expect(gatewayReads().length).toBeGreaterThan(0)
  })
})

describe('a fetch the shell cancels', () => {
  it('does nothing for a fetch cancelled before it began', async () => {
    const { host, gw, calls } = await started()
    const shell = new AbortController()
    shell.abort()
    await expect(host.answer({ kind: 'record-fetch', recordType: 'arw', value: TXID, partition: PARTITION, party: PARTY, maxBytes: 1024 }, shell.signal)).rejects.toThrow()
    expect(gw.requests).toEqual([])
    expect(calls).toEqual([])
  })

  it('moves a row\'s place in the order with the person\'s edit, for the next fetch', async () => {
    const { host, calls } = await started()
    host.loadOrder(moveRow(setMode(orderWith({ id: ROW, mode: 'on' }), ROW, 'off'), ROW, 0))
    expect(failure(await fetchOf(host, { path: '/doc.txt' }))).toMatchObject({ failure: 'unavailable' })
    expect(calls).toEqual([])
  })
})
