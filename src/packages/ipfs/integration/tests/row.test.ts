import { describe, expect, it } from 'vitest'
import { CID as Cid } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { generateKeyPair } from '@libp2p/crypto/keys'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { PARTITION_HEADER } from '../../../../protocols/ipfs-node/protocol.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW, NODE_ROW } from '../declaration.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const GATEWAY = 'https://gw.example'

const dag = await buildDag({ 'index.html': '<h1>site</h1>', 'app.js': 'run()', 'docs/a.txt': 'alpha' })
const CID = dag.root.toString()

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

  it('never serves a block that does not hash to its address: a gateway that lies is not believed', async () => {
    const { row, gw } = rowOver()
    for (const key of dag.blocks.keys()) gw.tamper(key)
    const answer = await row.mount(contextOf({ id: 'r2', own: GATEWAYS_ROW }), 'ipfs', CID, '') as { mountId: string | null, problem: string | null }
    if (answer.mountId === null) {
      expect(answer.problem).not.toBe(null)
      return
    }
    await expect(row.read(contextOf(), answer.mountId, '/', '', 0, 100)).rejects.toBeDefined()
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

  it('answers a missing path with a 404 page and an unknown mount with a refusal, and forgets the oldest mount past its bound', async () => {
    const { row } = rowOver()
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', CID, '') as { mountId: string }
    expect(await row.read(contextOf(), mounted.mountId, '/nothing.html', '', 0, 100)).toMatchObject({ status: 404 })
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

  it('does not believe the server: a block that does not hash to its address is refused', async () => {
    const { row } = rowOver()
    const { context, gw } = endpointContext()
    for (const key of dag.blocks.keys()) gw.tamper(key)
    const answer = await row.mount(context, 'ipfs', CID, '') as { mountId: string | null, problem: string | null }
    if (answer.mountId === null) {
      expect(answer.problem).not.toBe(null)
      return
    }
    await expect(row.read(context, answer.mountId, '/', '', 0, 100)).rejects.toBeDefined()
  })

  it('reads nothing for a row that is no row of its own, no node row, no gateways row and has no server, and says it is unavailable so the walk goes on', async () => {
    const { row, seen, gw } = rowOver()
    expect(await row.mount(contextOf({ id: 'somewhere' }), 'ipfs', CID, 'partition-a')).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(await row.mount(contextOf({ id: 'somewhere', own: 'other' }), 'ipfs', CID, 'partition-a')).toMatchObject({ mountId: null, problem: 'unavailable' })
    expect(seen).toEqual([])
    expect(gw.requests).toEqual([])
  })
})
