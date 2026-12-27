import { describe, expect, it } from 'vitest'
import { CID as Cid } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { fixedSize } from 'ipfs-unixfs-importer/chunker'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { PARTITION_HEADER } from '../../node/protocol.js'
import { buildDag, fakeGateways } from '../../library/tests/dag.test-helpers.js'
import { GATEWAYS, GATEWAYS_ROW, IPFS_DECLARATION, NAME_SERVICES, NODE_ROW } from '../declaration.js'
import { LOCAL_NODE_BLOCK_RETRY } from '../../library/gatherer.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const GATEWAY = 'https://gw.example'

const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()', 'docs/a.txt': 'alpha' })
const CID = dag.root.toString()
const tree = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee', 'docs/more/c.txt': 'sea' })
const long = await buildDag({ 'long.bin': Array.from({ length: 12 }, (_, at) => String(at).padStart(8, '0')).join('') }, { wrapWithDirectory: false, chunker: fixedSize({ chunkSize: 8 }) })

function contextOf (row?: NonNullable<IntegrationCallContext['row']>): IntegrationCallContext & { readonly lines: string[] } {
  const lines: string[] = []
  return { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: (line: string) => { lines.push(line) }, ...(row === undefined ? {} : { row }), lines } as never
}

function rowOver (blocks = dag.blocks) {
  const gw = fakeGateways(blocks)
  gw.missing.add(GATEWAY)
  const seen: Array<Record<string, string>> = []
  const fetch: typeof gw.fetch = async (url, init) => { seen.push({ url, ...init.headers }); return await gw.fetch(url, init) }
  return { gw, seen, row: createIpfsRow({ fetch, node: NODE, gateways: [GATEWAY], limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() }) }
}

/** The call context of a walk's row `node`: the row a mount is made for. */
const AS_NODE = { id: 'r1', own: NODE_ROW }
const text = (bytes: unknown): string => new TextDecoder().decode(bytes as Uint8Array)

describe('the IPFS row of PROTOCOL_0_1', () => {
  it('spells a CID and an IPNS key one way and refuses what is neither, and a scheme it does not serve', async () => {
    const { row } = rowOver()
    expect(await row.canonical(contextOf(), 'ipfs', CID)).toEqual({ name: CID, refusal: null })
    expect(await row.canonical(contextOf(), 'ipfs', 'not a cid')).toMatchObject({ name: null, refusal: expect.stringContaining('not a CID') })
    await expect(row.canonical(contextOf(), 'web3', CID)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('does not take a DNS name for a typed address: its DNSLink is the browser\'s to read, never looked up here', async () => {
    const { row, gw } = rowOver()
    expect(await row.canonical(contextOf(), 'ipns', 'docs.example')).toMatchObject({ name: null, refusal: expect.stringContaining('DNS name') })
    expect(gw.requests).toEqual([])
  })

  it('takes an IPNS key written under ipfs only for a row of a walk, whose records are all read under one scheme', async () => {
    const { row } = rowOver()
    const pair = await generateKeyPair('Ed25519')
    const key = Cid.createV1(0x72, pair.publicKey.toMultihash()).toString(base36)
    expect(await row.canonical(contextOf({ id: 'r', own: NODE_ROW }), 'ipfs', key)).toEqual({ name: key, refusal: null })
    expect(await row.canonical(contextOf(), 'ipns', key)).toEqual({ name: key, refusal: null })
  })

  it('mounts a CID and answers a path in slices, every block checked, from the node for the row `node`', async () => {
    const { row, gw, seen } = rowOver()
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', CID, 'partition-a') as { mountId: string, identity: string, problem: null }
    expect(mounted).toMatchObject({ mountId: 'm1', problem: null, identity: expect.stringMatching(/^cid:b/) })
    const first = await row.read(contextOf(), mounted.mountId, '/', '', 0, 5) as { status: number, headers: Array<{ name: string, value: string }>, size: number, bytes: Uint8Array, end: boolean }
    expect(first).toMatchObject({ status: 200, size: 13, end: false })
    expect(first.headers).toContainEqual({ name: 'content-type', value: 'text/html; charset=utf-8' })
    const rest = await row.read(contextOf(), mounted.mountId, '/', '', 5, 1000) as typeof first
    expect(text(first.bytes) + text(rest.bytes)).toBe('<h1>site</h1>')
    expect(rest.end).toBe(true)
    expect(gw.requests.every((url) => url.startsWith(NODE))).toBe(true)
    expect(seen.some((each) => each[PARTITION_HEADER] === 'partition-a')).toBe(true)
  })

  it('types an empty index page the same on every read', async () => {
    const empty = await buildDag({ 'index.html': '' })
    const { row } = rowOver(empty.blocks)
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', empty.root.toString(), 'partition-a') as { mountId: string }
    for (let read = 0; read < 2; read++) {
      const answered = await row.read(contextOf(), mounted.mountId, '/', '', 0, 100) as { headers: Array<{ name: string, value: string }>, size: number }
      expect(answered.size).toBe(0)
      expect(answered.headers).toContainEqual({ name: 'content-type', value: 'text/html; charset=utf-8' })
    }
  })

  it('reads nothing for a call that names no row, from the node or a gateway: a typed address is walked by the browser through the person\'s rows, each asked as that row', async () => {
    const { row, gw } = rowOver()
    gw.missing.delete(GATEWAY)
    expect(await row.mount(contextOf(), 'ipfs', CID, 'partition-a')).toMatchObject({ mountId: null, identity: null, problem: 'unavailable', detail: expect.stringContaining('names none') })
    expect(await row.mount(contextOf(), 'ipns', CID, 'partition-a')).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(gw.requests).toEqual([])
    // What reads nothing still spells an address, so the browser can ask it before it asks for a row.
    expect(await row.canonical(contextOf(), 'ipfs', CID)).toEqual({ name: CID, refusal: null })
  })

  it('reads from the gateways only for the row `gateways`, and from the node for the row `node`', async () => {
    const { row, gw } = rowOver()
    gw.missing.add(NODE)
    gw.missing.delete(GATEWAY)
    const viaGateways = await row.mount(contextOf({ id: 'r2', own: GATEWAYS_ROW }), 'ipfs', CID, '') as { mountId: string | null, problem: string | null }
    expect(viaGateways.problem).toBe(null)
    expect(gw.requests.every((url) => url.startsWith(GATEWAY))).toBe(true)
    gw.requests.length = 0
    gw.missing.delete(NODE)
    gw.missing.add(GATEWAY)
    const viaNode = await row.mount(contextOf({ id: 'r1', own: NODE_ROW }), 'ipfs', CID, '') as { problem: string | null }
    expect(viaNode.problem).toBe(null)
    expect(gw.requests.every((url) => url.startsWith(NODE))).toBe(true)
  })

  it('says unavailable, in words that name the node, when it cannot give the content, so the walk goes on to the next row', async () => {
    const { row, gw } = rowOver()
    gw.missing.add(NODE)
    const answer = await row.mount(contextOf({ id: 'r1', own: NODE_ROW }), 'ipfs', CID, '') as { mountId: null, problem: string, detail: string }
    expect(answer).toMatchObject({ mountId: null, problem: 'unavailable', detail: expect.stringContaining("Orivon's IPFS node") })
    expect(gw.requests.some((url) => url.startsWith(GATEWAY))).toBe(false)
  })

  it('never serves a block that does not hash to its address: a gateway that lies is not believed, and the answer says the source lied', async () => {
    const { row, gw } = rowOver()
    gw.missing.delete(GATEWAY)
    gw.missing.add(NODE)
    for (const key of dag.blocks.keys()) gw.tamper(key)
    // The root block is read before the mount is taken, so a gateway that lies about it ends the mount, and the walk goes on to the next row.
    const answer = await row.mount(contextOf({ id: 'r2', own: GATEWAYS_ROW }), 'ipfs', CID, '')
    expect(answer).toMatchObject({ mountId: null, problem: 'unverifiable' })
  })

  it('reads the root block of a mount before taking it for every row, so a row whose server answers nothing in the time the walk gives it hands the walk on, and takes the mount only once the root is served', async () => {
    const { row, gw } = rowOver()
    gw.missing.delete(GATEWAY)
    gw.missing.add(NODE)
    const asked = gw.requests.length
    const answer = await row.mount(contextOf({ id: 'r2', own: GATEWAYS_ROW }), 'ipfs', CID, '') as { mountId: string, problem: null }
    expect(answer.problem).toBe(null)
    expect(gw.requests.length, 'the root block was asked for at the mount').toBeGreaterThan(asked)
    const dead = rowOver()
    dead.gw.missing.add(GATEWAY)
    expect(await dead.row.mount(contextOf({ id: 'r2', own: GATEWAYS_ROW }), 'ipfs', CID, '')).toMatchObject({ mountId: null, problem: 'unavailable' })
  })

  it('redirects a folder without an index to its slash form and lists it under a policy that loads nothing', async () => {
    const folder = await buildDag({ 'docs/a.txt': 'alpha', 'docs/b.txt': 'beta' })
    const { row } = rowOver(folder.blocks)
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', folder.root.toString(), '') as { mountId: string }
    expect(await row.read(contextOf(), mounted.mountId, '/docs', 'x=1', 0, 1000)).toMatchObject({ status: 301, headers: [{ name: 'location', value: '/docs/?x=1' }] })
    const listing = await row.read(contextOf(), mounted.mountId, '/docs/', '', 0, 100000) as { status: number, headers: Array<{ name: string, value: string }>, bytes: Uint8Array }
    expect(listing.status).toBe(200)
    expect(listing.headers).toContainEqual({ name: 'content-security-policy', value: "default-src 'none'" })
    expect(text(listing.bytes)).toContain('a.txt')
  })

  it('redirects a folder that has an index page to its slash form, keeping the query, and serves a file and the slash form as they are', async () => {
    const site = await buildDag({ 'guide/index.html': '<h1>guide</h1>', 'guide/style.css': 'a{}' })
    const { row } = rowOver(site.blocks)
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', site.root.toString(), '') as { mountId: string }
    expect(await row.read(contextOf(), mounted.mountId, '/guide', 'x=1', 0, 1000)).toMatchObject({ status: 301, headers: [{ name: 'location', value: '/guide/?x=1' }] })
    for (const path of ['/guide/', '/guide/index.html', '/guide/style.css']) expect(await row.read(contextOf(), mounted.mountId, path, '', 0, 1000)).toMatchObject({ status: 200 })
  })

  it('serves the page a rule of the site chose at the address that was asked', async () => {
    const site = await buildDag({ _redirects: '/* /app/index.html 200\n', 'app/index.html': '<h1>app</h1>' })
    const { row } = rowOver(site.blocks)
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', site.root.toString(), '') as { mountId: string }
    expect(await row.read(contextOf(), mounted.mountId, '/deep/address', '', 0, 1000)).toMatchObject({ status: 200 })
  })

  it('answers a missing path with a bare 404 and an unknown mount with a refusal, and forgets the oldest mount past its bound', async () => {
    const { row } = rowOver()
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', CID, '') as { mountId: string }
    expect(await row.read(contextOf(), mounted.mountId, '/nothing.html', '', 0, 100)).toMatchObject({ status: 404, headers: [], bytes: new Uint8Array(), end: true })
    await expect(row.read(contextOf(), 'nope', '/', '', 0, 100)).rejects.toMatchObject({ code: 'invalid' })
    const small = createIpfsRow({ fetch: fakeGateways(dag.blocks).fetch, node: NODE, maxMounts: 1, newMountId: (() => { let n = 0; return () => `s${String(++n)}` })() })
    await small.mount(contextOf(AS_NODE), 'ipfs', CID, '')
    await small.mount(contextOf(AS_NODE), 'ipfs', CID, '')
    await expect(small.read(contextOf(), 's1', '/', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
  })

  it('says what it is doing on the loading screen under the integration\'s name', async () => {
    const { row } = rowOver()
    const context = contextOf(AS_NODE)
    await row.mount(context, 'ipfs', CID, '')
    expect(context.lines.length).toBeGreaterThan(0)
  })
})

describe('the IPFS row asked for a folder and a path, and for bytes that fail their check', () => {
  const mountOf = async (row: ReturnType<typeof rowOver>['row'], root: string): Promise<string> => ((await row.mount(contextOf(AS_NODE), 'ipfs', root, '')) as { mountId: string }).mountId

  type Answer = { status: number, headers: unknown[], size: number | null, bytes: Uint8Array, end: boolean, entry?: { kind: string, size?: number, entries?: Array<{ name: string, kind: string, size: number }>, more?: boolean }, listing?: true, problem?: string, detail?: string }

  it('lists the entries of a folder, each typed, with no byte, and a file as a file with no entries', async () => {
    const { row } = rowOver(tree.blocks)
    const id = await mountOf(row, tree.root.toString())
    const root = await row.read(contextOf(), id, '/', '', 0, 0, 'list') as Answer
    expect(root).toMatchObject({ status: 200, size: null, end: true, entry: { kind: 'folder', more: false } })
    expect(root.bytes).toHaveLength(0)
    expect(root.entry?.entries?.map((entry) => [entry.name, entry.kind]).sort()).toEqual([['a.txt', 'file'], ['docs', 'folder']])
    expect(root.entry?.entries?.find((entry) => entry.name === 'a.txt')?.size).toBe(5)
    expect((await row.read(contextOf(), id, '/docs', '', 0, 0, 'list') as Answer).entry?.entries?.map((entry) => entry.name).sort()).toEqual(['b.txt', 'more'])
    expect((await row.read(contextOf(), id, '/docs/b.txt', '', 0, 0, 'list') as Answer).entry).toEqual({ kind: 'file', entries: [], more: false })
  })

  it('says what a path is and how large from the node it ends at, a folder as a folder', async () => {
    const { row } = rowOver(tree.blocks)
    const id = await mountOf(row, tree.root.toString())
    expect((await row.read(contextOf(), id, '/a.txt', '', 0, 0, 'stat') as Answer).entry).toEqual({ kind: 'file', size: 5 })
    const folder = (await row.read(contextOf(), id, '/docs', '', 0, 0, 'stat') as Answer).entry
    expect(folder).toMatchObject({ kind: 'folder' })
    expect(folder?.size).toBeGreaterThan(6)
  })

  it('answers 404 and no entry for a path that names nothing, whichever the form', async () => {
    const { row } = rowOver(tree.blocks)
    const id = await mountOf(row, tree.root.toString())
    for (const form of ['list', 'stat']) {
      const answer = await row.read(contextOf(), id, '/nothing', '', 0, 0, form) as Answer
      expect(answer).toMatchObject({ status: 404, end: true })
      expect(answer.entry).toBeUndefined()
    }
  })

  it('refuses a form it does not know and a form on a mount it never minted, as invalid', async () => {
    const { row } = rowOver(tree.blocks)
    const id = await mountOf(row, tree.root.toString())
    await expect(row.read(contextOf(), id, '/', '', 0, 0, 'bytes')).rejects.toMatchObject({ code: 'invalid' })
    await expect(row.read(contextOf(), 'nope', '/', '', 0, 0, 'list')).rejects.toMatchObject({ code: 'invalid' })
  })

  it('answers a read with no form as before, and says `listing` only for the page of a folder and the redirect to its slash form', async () => {
    const { row } = rowOver(tree.blocks)
    const id = await mountOf(row, tree.root.toString())
    const file = await row.read(contextOf(), id, '/a.txt', '', 0, 100) as Answer
    expect(Object.keys(file).sort()).toEqual(['bytes', 'end', 'headers', 'size', 'status'])
    expect(text(file.bytes)).toBe('hello')
    expect(await row.read(contextOf(), id, '/docs', '', 0, 100)).toMatchObject({ status: 301, listing: true })
    const page = await row.read(contextOf(), id, '/docs/', '', 0, 100000) as Answer
    expect(page).toMatchObject({ status: 200, listing: true })
    expect(text(page.bytes)).toContain('b.txt')
  })

  it('answers a mount of the node\'s row whose root block fails its hash as unverifiable, and not as a refusal', async () => {
    const { row, gw } = rowOver(tree.blocks)
    gw.tamper(tree.root.toString())
    expect(await row.mount(contextOf({ id: 'r1', own: NODE_ROW }), 'ipfs', tree.root.toString(), '')).toMatchObject({ mountId: null, identity: null, problem: 'unverifiable', detail: expect.any(String) })
  })

  it('answers a read whose bytes fail their check as unverifiable: a 502, no byte, no more than 140 characters of detail, and never a thrown error', async () => {
    const { row, gw } = rowOver(long.blocks)
    const id = await mountOf(row, long.root.toString())
    const leaf = [...long.blocks.keys()].find((key) => key !== long.root.toString()) as string
    gw.tamper(leaf)
    const answer = await row.read(contextOf(), id, '/', '', 0, 1000) as Answer
    expect(answer).toMatchObject({ status: 502, size: null, end: true, problem: 'unverifiable', detail: expect.any(String) })
    expect(answer.bytes).toHaveLength(0)
    expect(answer.detail?.length).toBeLessThanOrEqual(140)
  })

  it('answers a folder\'s entries as unverifiable too when the folder\'s own block fails its hash after the mount', async () => {
    const { row, gw } = rowOver(tree.blocks)
    const id = await mountOf(row, tree.root.toString())
    const docs = [...tree.blocks.keys()].filter((key) => key !== tree.root.toString())
    for (const key of docs) gw.tamper(key)
    const answer = await row.read(contextOf(), id, '/docs', '', 0, 0, 'list') as Answer
    expect(answer).toMatchObject({ status: 502, problem: 'unverifiable' })
    expect(answer.entry).toBeUndefined()
  })
})

describe('the IPFS row for a row another integration brought with a server', () => {
  const ORIGIN = 'https://endpoint.example'

  /** A context whose row has a server: the way to it is the fetch the browser would give, over the fake gateways, and every path it was asked is kept. */
  function endpointContext (blocks = dag.blocks) {
    const gw = fakeGateways(blocks)
    const paths: string[] = []
    const fetch = async (path: string, init?: { readonly headers?: Readonly<Record<string, string>> }): Promise<Response> => { paths.push(path); return await gw.fetch(`${ORIGIN}${path}`, { headers: init?.headers ?? {}, signal: new AbortController().signal }) }
    return { paths, gw, context: contextOf({ id: 'https://x.example#gw@ipfs', endpoint: { name: 'Gateway Co', origin: ORIGIN, fetch } }) }
  }

  it('reads that server alone, through the fetch it was given, and never the node, the gateways or the page\'s own fetch', async () => {
    const { row, seen } = rowOver()
    const { context, paths, gw } = endpointContext()
    const mounted = await row.mount(context, 'ipfs', CID, 'partition-a') as { mountId: string, problem: null, identity: string }
    expect(mounted).toMatchObject({ problem: null, identity: expect.stringMatching(/^cid:b/) })
    const first = await row.read(context, mounted.mountId, '/', '', 0, 64) as { status: number, bytes: Uint8Array }
    expect(first.status).toBe(200)
    expect(text(first.bytes)).toBe('<h1>site</h1>')
    expect(paths.length).toBeGreaterThan(0)
    expect(paths.every((path) => path.startsWith('/ipfs/'))).toBe(true)
    expect(gw.requests.every((url) => url.startsWith(`${ORIGIN}/`))).toBe(true)
    expect(seen).toEqual([])
  })

  /** A context whose row has a server reached through a fetch that lasts as long as its call, as the browser's does: once `end` is called every request is refused as closed. */
  function callBoundContext (gw: ReturnType<typeof fakeGateways>, paths: string[]) {
    let open = true
    const fetch = async (path: string, init?: { readonly headers?: Readonly<Record<string, string>> }): Promise<Response> => {
      if (!open) throw Object.assign(new Error('the call ended'), { code: 'closed' })
      paths.push(path)
      return await gw.fetch(`${ORIGIN}${path}`, { headers: init?.headers ?? {}, signal: new AbortController().signal })
    }
    return { end: () => { open = false }, context: contextOf({ id: 'https://x.example#gw@ipfs', endpoint: { name: 'Gateway Co', origin: ORIGIN, fetch } }) }
  }

  it('reads a mount through the fetch of the read that asks, since the fetch of the call that made the mount ends with it', async () => {
    const { row } = rowOver()
    const gw = fakeGateways(dag.blocks)
    const paths: string[] = []
    const mounting = callBoundContext(gw, paths)
    const mounted = await row.mount(mounting.context, 'ipfs', CID, 'partition-a') as { mountId: string, problem: null }
    expect(mounted.problem).toBeNull()
    mounting.end()
    const reading = callBoundContext(gw, paths)
    const first = await row.read(reading.context, mounted.mountId, '/', '', 0, 64) as { status: number, bytes: Uint8Array }
    expect(first.status).toBe(200)
    expect(text(first.bytes)).toBe('<h1>site</h1>')
    reading.end()
    const second = await row.read(callBoundContext(gw, paths).context, mounted.mountId, '/app.js', '', 0, 64) as { status: number, bytes: Uint8Array }
    expect(text(second.bytes)).toBe('run()')
    expect(paths.every((path) => path.startsWith('/ipfs/'))).toBe(true)
  })

  it('reads nothing for a read that carries no server, or the server of another origin than the mount\'s, and never through the call that ended', async () => {
    const { row, seen } = rowOver()
    const gw = fakeGateways(dag.blocks)
    const paths: string[] = []
    const mounting = callBoundContext(gw, paths)
    const mounted = await row.mount(mounting.context, 'ipfs', CID, 'partition-a') as { mountId: string }
    mounting.end()
    await expect(row.read(contextOf(), mounted.mountId, '/', '', 0, 64)).rejects.toMatchObject({ failure: 'unavailable' })
    const elsewhere = contextOf({ id: 'https://x.example#gw@ipfs', endpoint: { name: 'Gateway Co', origin: 'https://elsewhere.example', fetch: async (path) => { paths.push(`elsewhere${path}`); return await gw.fetch(`https://elsewhere.example${path}`, { headers: {}, signal: new AbortController().signal }) } } })
    await expect(row.read(elsewhere, mounted.mountId, '/', '', 0, 64)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(paths.filter((path) => path.startsWith('elsewhere'))).toEqual([])
    expect(seen).toEqual([])
  })

  it('does not believe the server: a block that does not hash to its address is refused', async () => {
    const { row } = rowOver()
    const { context, gw } = endpointContext()
    for (const key of dag.blocks.keys()) gw.tamper(key)
    const answer = await row.mount(context, 'ipfs', CID, '') as { mountId: string | null, problem: string | null }
    if (answer.mountId === null) {
      expect(answer.problem).toBe('unverifiable')
      return
    }
    expect(await row.read(context, answer.mountId, '/', '', 0, 100)).toMatchObject({ status: 502, problem: 'unverifiable' })
  })

  it('reads nothing for a row that is no row of its own, no node row, no gateways row and has no server, and says it is unavailable so the walk goes on', async () => {
    const { row, seen, gw } = rowOver()
    expect(await row.mount(contextOf({ id: 'somewhere' }), 'ipfs', CID, 'partition-a')).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(await row.mount(contextOf({ id: 'somewhere', own: 'other' }), 'ipfs', CID, 'partition-a')).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(seen).toEqual([])
    expect(gw.requests).toEqual([])
  })
})

describe('the wait before the node is asked again for a block it could not give', () => {
  /** A row over a fake node that answers the first ask of every block with `status`, with the retry wait a test build is lent. */
  const answered = async (status: number, nodeRetryWaitMs: number | undefined): Promise<{ elapsed: number, body: string, asked: number }> => {
    const gw = fakeGateways(dag.blocks)
    const row = createIpfsRow({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], ...(nodeRetryWaitMs !== undefined && { nodeRetryWaitMs }), limits: { blockTimeoutMs: 500 }, newMountId: () => 'm1' })
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', CID, 'partition-a') as { mountId: string }
    gw.failNext(NODE, status, 1)
    const before = gw.requests.length
    const started = Date.now()
    const answer = await row.read(contextOf(), mounted.mountId, '/app.js', '', 0, 1000) as { status: number, bytes: Uint8Array }
    return { elapsed: Date.now() - started, body: `${String(answer.status)} ${text(answer.bytes)}`, asked: gw.requests.length - before }
  }

  it.each([404, 504])('is the one a test build lends the page, so a file the node answers %i for is asked for again at once', async (status) => {
    const { elapsed, body, asked } = await answered(status, 40)
    expect(body).toBe('200 run()')
    expect(asked).toBe(2)
    expect(elapsed).toBeGreaterThanOrEqual(35)
    // Under the wait of an ordinary build, so the lent one was waited.
    expect(elapsed).toBeLessThan(LOCAL_NODE_BLOCK_RETRY.waitMs)
  })
})

describe('the servers the IPFS row reaches', () => {
  const declared = new Set([...(IPFS_DECLARATION.capabilities?.net?.tcp?.connect ?? []), ...(IPFS_DECLARATION.capabilities?.net?.https?.connect ?? [])] as string[])
  const hostOf = (url: string): string => { const parsed = new URL(url); return `${parsed.hostname}:${parsed.port === '' ? (parsed.protocol === 'https:' ? '443' : '80') : parsed.port}` }

  it('asks no origin outside what its declaration reaches, whichever row reads and whether it finds the content or not: the node, every gateway and every name service, and nothing else', async () => {
    const gw = fakeGateways(dag.blocks)
    for (const origin of [NODE, ...GATEWAYS, ...NAME_SERVICES]) gw.missing.add(origin)
    const row = createIpfsRow({ fetch: gw.fetch, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
    const pair = await generateKeyPair('Ed25519')
    const key = Cid.createV1(0x72, pair.publicKey.toMultihash()).toString(base36)
    for (const [own, address] of [[NODE_ROW, CID], [GATEWAYS_ROW, CID], [GATEWAYS_ROW, key], [NODE_ROW, key]] as const) await row.mount(contextOf({ id: 'r', own }), 'ipfs', address, 'partition-a').catch(() => undefined)
    const reached = new Set(gw.requests.map(hostOf))
    expect(reached.size).toBeGreaterThan(0)
    for (const host of reached) expect(declared.has(host), `${host} is not a server the declaration reaches`).toBe(true)
  })

  it('reads a row another integration brought only on that row\'s own server: a path on any other origin is refused before a request is made', async () => {
    const gw = fakeGateways(dag.blocks)
    const row = createIpfsRow({ fetch: gw.fetch, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }, newMountId: () => 'm1' })
    const reached: string[] = []
    const endpoint = { name: 'Mirror', origin: 'https://mirror.example', principal: 'p', fetch: async (path: string) => { reached.push(path); return new Response('x', { status: 404 }) } }
    await row.mount(contextOf({ id: 'r', own: 'mirror', endpoint } as never), 'ipfs', CID, 'partition-a').catch(() => undefined)
    expect(gw.requests).toEqual([])
    expect(reached.every((path) => path.startsWith('/'))).toBe(true)
  })
})

describe('what a site\'s own rules answer through the IPFS row', () => {
  async function mounted (redirects: string) {
    const site = await buildDag({ _redirects: redirects, 'index.html': 'home', '404.html': 'own missing page' })
    const { row, gw } = rowOver(site.blocks)
    gw.missing.delete(GATEWAY)
    const { mountId } = await row.mount(contextOf(AS_NODE), 'ipfs', site.root.toString(), 'partition-a') as { mountId: string }
    return async (path: string, query = '') => await row.read(contextOf(), mountId, path, query, 0, 1000) as { status: number, headers: Array<{ name: string, value: string }>, size: number, bytes: Uint8Array }
  }

  it('redirects, with the person\'s query over the rule\'s', async () => {
    const read = await mounted('/old /new?b=rule&a=rule 302\n')
    expect(await read('/old', 'a=mine&c=3')).toMatchObject({ status: 302, size: 0, headers: [{ name: 'location', value: '/new?b=rule&a=mine&c=3' }] })
  })

  it('sends the page a rule names with its status, and serves a rewrite at the address asked', async () => {
    const read = await mounted('/gone /404.html 410\n/swap /404.html 200\n')
    const gone = await read('/gone')
    expect([gone.status, text(gone.bytes)]).toEqual([410, 'own missing page'])
    const swap = await read('/swap')
    expect([swap.status, text(swap.bytes)]).toEqual([200, 'own missing page'])
  })

  it('answers 500 with the line when the site\'s file does not read, as a page of its own', async () => {
    const read = await mounted('nonsense\n')
    const broken = await read('/missing')
    expect(broken.status).toBe(500)
    expect(text(broken.bytes)).toContain('This site has a mistake in it')
    expect(text(broken.bytes)).toContain('line 1')
  })
})
