// A kept copy at `ipfskept://<name>`: the row mounts it under the copy's own key and for the node's row alone, finds a copy that was let go of before it asks for a block, and puts the narrowing policies on every answer.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { PARTITION_HEADER } from '../../../../protocols/ipfs-node/protocol.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW, NODE_ROW } from '../declaration.js'
import { KEPT_SCHEME, keptSpaceOf, newKeptName } from '../kept-address.js'
import { KEPT_CSP, KEPT_GONE_WORDS, KEPT_PERMISSIONS, PINS_HELD_MS, createKeptPins } from '../kept-mount.js'
import { createIpfsRow } from '../row.js'

const NODE = 'http://localhost:24451'
const dag = await buildDag({ 'index.html': '<h1>Garden notes</h1>', 'notes/a.txt': 'tomatoes in May' })
const ROOT = dag.root.toString()
const AS_NODE = { id: 'r1', own: NODE_ROW }
const text = (bytes: unknown): string => new TextDecoder().decode(bytes as Uint8Array)

function contextOf (row?: NonNullable<IntegrationCallContext['row']>): IntegrationCallContext {
  return { depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, use: (async () => { throw new Error('no use') }) as never, progress: () => {}, ...(row === undefined ? {} : { row }) } as never
}

/** The node on this computer: blocks for every request, and a list of pins for each space it is asked about. */
function nodeWith (pinned: Record<string, readonly string[]>) {
  const gw = fakeGateways(dag.blocks)
  const pinLists: Record<string, string[]> = Object.fromEntries(Object.entries(pinned).map(([space, roots]) => [space, [...roots]]))
  const asked: Array<{ path: string, space: string | undefined }> = []
  const fetch: typeof gw.fetch = async (url, init) => {
    const parsed = new URL(url)
    asked.push({ path: parsed.pathname, space: init.headers[PARTITION_HEADER] })
    if (parsed.pathname === '/orivon/pins') return Response.json({ pins: (pinLists[init.headers[PARTITION_HEADER] ?? ''] ?? []).map((cid) => ({ cid, blocks: 1, bytes: 1 })) })
    return await gw.fetch(url, init)
  }
  const row = createIpfsRow({ fetch, node: NODE, limits: { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }, newMountId: (() => { let n = 0; return () => `m${String(++n)}` })() })
  const blocksAsked = (): number => gw.requests.length
  return { gw, row, asked, pinLists, blocksAsked }
}

type Answer = { status: number, headers: Array<{ name: string, value: string }>, bytes: Uint8Array, end: boolean }
const headerOf = (answer: Answer, name: string): string[] => answer.headers.filter((header) => header.name === name).map((header) => header.value)

describe('the IPFS row serving a kept copy', () => {
  it('spells only a name of a copy, and refuses any other shape in words', async () => {
    const { row, asked } = nodeWith({})
    const name = newKeptName()
    expect(await row.canonical(contextOf(), KEPT_SCHEME, name)).toEqual({ name, refusal: null })
    for (const wrong of [ROOT, name.toUpperCase(), name.slice(1), `${name}a`, 'garden', '']) expect(await row.canonical(contextOf(), KEPT_SCHEME, wrong), wrong).toMatchObject({ name: null, refusal: expect.stringContaining('26') })
    // A name of a copy typed under the other schemes of the package is no address (no content id, key or DNS name): a call that names no row refuses it. The walk of the person's rows spells it once for each row, under the scheme its records are read under.
    for (const scheme of ['ipfs', 'ipns']) expect(await row.canonical(contextOf(), scheme, name), scheme).toMatchObject({ name: null, refusal: expect.any(String) })
    expect(await row.canonical(contextOf(AS_NODE), 'ipfs', name)).toEqual({ name, refusal: null })
    expect(asked).toEqual([])
  })

  it('mounts the copy under its own key and never the partition handed in, answers no identity, and serves the folder', async () => {
    const name = newKeptName()
    const space = await keptSpaceOf(name)
    const { row, gw, asked } = nodeWith({ [space]: [ROOT] })
    // The walk of the person's rows hands every row the scheme its records are read under, `ipfs`, and the typed name.
    const mounted = await row.mount(contextOf(AS_NODE), 'ipfs', name, 'the-sites-own-partition') as { mountId: string, identity: unknown, problem: unknown }
    expect(mounted).toMatchObject({ mountId: 'm1', identity: null, problem: null })
    expect(await row.mount(contextOf(AS_NODE), KEPT_SCHEME, name, 'the-sites-own-partition')).toMatchObject({ mountId: 'm2', identity: null, problem: null })
    const page = await row.read(contextOf(AS_NODE), mounted.mountId, '/', '', 0, 1000) as Answer
    expect(page).toMatchObject({ status: 200, end: true })
    expect(text(page.bytes)).toBe('<h1>Garden notes</h1>')
    expect(asked.some((request) => request.space === 'the-sites-own-partition')).toBe(false)
    expect(asked.filter((request) => request.path.startsWith('/ipfs/')).every((request) => request.space === space)).toBe(true)
    expect(asked.some((request) => request.path.startsWith('/ipfs/'))).toBe(true)
    expect(gw.requests.every((url) => url.startsWith(NODE))).toBe(true)
  })

  it('answers unavailable, so the walk goes on to the node\'s row, for the gateways row, a row another integration brought and a call with no row, and asks the node nothing', async () => {
    const name = newKeptName()
    const { row, asked, gw } = nodeWith({ [await keptSpaceOf(name)]: [ROOT] })
    const endpoint = { name: 'Other', origin: 'https://other.example', fetch: async () => await Promise.reject(new Error('never asked')) }
    for (const row_ of [{ id: 'r2', own: GATEWAYS_ROW }, { id: 'r3', endpoint }, undefined]) {
      for (const scheme of [KEPT_SCHEME, 'ipfs']) expect(await row.mount(contextOf(row_), scheme, name, ''), scheme).toMatchObject({ mountId: null, identity: null, problem: 'unavailable' })
    }
    expect(await row.mount(contextOf(AS_NODE), KEPT_SCHEME, 'not-a-name', '')).toMatchObject({ mountId: null, problem: 'refused' })
    expect(asked).toEqual([])
    expect(gw.requests).toEqual([])
  })

  it('is not found when the copy pins no root or more than one, and reads no block for it', async () => {
    const name = newKeptName()
    const space = await keptSpaceOf(name)
    const { row, gw, pinLists } = nodeWith({ [space]: [] })
    expect(await row.mount(contextOf(AS_NODE), KEPT_SCHEME, name, '')).toMatchObject({ mountId: null, identity: null, problem: 'not-found', detail: KEPT_GONE_WORDS })
    pinLists[space] = [ROOT, dag.blocks.keys().next().value as string]
    expect(await row.mount(contextOf(AS_NODE), KEPT_SCHEME, name, '')).toMatchObject({ mountId: null, problem: 'not-found' })
    expect(gw.requests).toEqual([])
  })

  it('answers a bare 404 and asks for no block once the root has left the space\'s pins', async () => {
    const name = newKeptName()
    const space = await keptSpaceOf(name)
    const { row, gw, pinLists } = nodeWith({ [space]: [ROOT] })
    const { mountId } = await row.mount(contextOf(AS_NODE), KEPT_SCHEME, name, '') as { mountId: string }
    const asked = gw.requests.length
    pinLists[space] = []
    const gone = await row.read(contextOf(AS_NODE), mountId, '/', '', 0, 1000) as Answer
    expect(gone).toMatchObject({ status: 404, end: true })
    expect(gone.bytes.length).toBe(0)
    expect(gw.requests.length).toBe(asked)
  })

  it('puts the copy\'s policy and one permissions policy on every answer: a file, a missing path, a listing, a stat and a copy that is gone', async () => {
    const name = newKeptName()
    const space = await keptSpaceOf(name)
    const { row } = nodeWith({ [space]: [ROOT] })
    const { mountId } = await row.mount(contextOf(AS_NODE), KEPT_SCHEME, name, '') as { mountId: string }
    const answers = [
      await row.read(contextOf(AS_NODE), mountId, '/', '', 0, 1000) as Answer,
      await row.read(contextOf(AS_NODE), mountId, '/notes/a.txt', '', 0, 5) as Answer,
      await row.read(contextOf(AS_NODE), mountId, '/nothing.txt', '', 0, 5) as Answer,
      await row.read(contextOf(AS_NODE), mountId, '/notes/', '', 0, 1000, 'list') as Answer,
      await row.read(contextOf(AS_NODE), mountId, '/notes/a.txt', '', 0, 1000, 'stat') as Answer
    ]
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 404, 200, 200])
    // A policy the browser enforces beside its own, so the copy's page reaches nothing by fetch, XHR, a socket, a beacon or a form.
    expect(KEPT_CSP).toContain("connect-src 'none'")
    expect(KEPT_CSP).toContain("form-action 'none'")
    // No plugin, no framing by another origin, and no source that names another host or any host.
    expect(KEPT_CSP).toContain("object-src 'none'")
    expect(KEPT_CSP).toContain("frame-ancestors 'self'")
    expect(KEPT_CSP).not.toMatch(/https?:|wss?:|\*/)
    expect(KEPT_PERMISSIONS).toMatch(/camera=\(\)/)
    expect(KEPT_PERMISSIONS).not.toMatch(/=\(self\)|=\*/)
    for (const answer of answers) {
      expect(headerOf(answer, 'content-security-policy')).toContain(KEPT_CSP)
      expect(headerOf(answer, 'permissions-policy')).toEqual([KEPT_PERMISSIONS])
      expect(headerOf(answer, 'referrer-policy')).toEqual(['no-referrer'])
    }
  })

  it('carries both headers on the answer of a copy that is gone, with the node asked for the list and for nothing else', async () => {
    const name = newKeptName()
    const space = await keptSpaceOf(name)
    const { row, pinLists, asked } = nodeWith({ [space]: [ROOT] })
    const { mountId } = await row.mount(contextOf(AS_NODE), KEPT_SCHEME, name, '') as { mountId: string }
    pinLists[space] = []
    asked.length = 0
    const gone = await row.read(contextOf(AS_NODE), mountId, '/', '', 0, 1000) as Answer
    expect(gone.status).toBe(404)
    expect(headerOf(gone, 'content-security-policy')).toEqual([KEPT_CSP])
    expect(headerOf(gone, 'permissions-policy')).toEqual([KEPT_PERMISSIONS])
    expect(headerOf(gone, 'referrer-policy')).toEqual(['no-referrer'])
    expect(asked).toEqual([{ path: '/orivon/pins', space }])
  })
})

describe('the list of what a copy pins', () => {
  const listing = (roots: () => readonly string[], calls: string[]) => async (url: string, init: { headers: Readonly<Record<string, string>> }): Promise<Response> => {
    calls.push(`${new URL(url).pathname} ${init.headers[PARTITION_HEADER] ?? ''}`)
    return Response.json({ pins: roots().map((cid) => ({ cid })) })
  }

  it('is asked once for the reads that come within the hold, and again after it', async () => {
    let now = 1_000
    let roots = [ROOT]
    const calls: string[] = []
    const pins = createKeptPins({ fetch: listing(() => roots, calls), endpoint: NODE, now: () => now })
    expect(await Promise.all([pins.holds('space-a', ROOT), pins.holds('space-a', ROOT), pins.holds('space-a', ROOT)])).toEqual([true, true, true])
    expect(calls).toEqual(['/orivon/pins space-a'])
    roots = []
    now += PINS_HELD_MS - 1
    expect(await pins.holds('space-a', ROOT)).toBe(true)
    now += 1
    expect(await pins.holds('space-a', ROOT)).toBe(false)
    expect(calls).toHaveLength(2)
  })

  it('holds a space\'s answer apart from another\'s and never holds a failed one', async () => {
    const calls: string[] = []
    let up = false
    const pins = createKeptPins({
      fetch: async (url, init) => up ? await listing(() => [ROOT], calls)(url, init) : new Response('down', { status: 503 }),
      endpoint: NODE,
      now: () => 5
    })
    await expect(pins.holds('space-a', ROOT)).rejects.toMatchObject({ failure: 'unavailable' })
    up = true
    expect(await pins.holds('space-a', ROOT)).toBe(true)
    expect(await pins.holds('space-b', ROOT)).toBe(true)
    expect(calls).toEqual(['/orivon/pins space-a', '/orivon/pins space-b'])
  })

  it('says unavailable, not a copy that is gone, when the node answers with something it cannot read', async () => {
    for (const answer of [Response.json({ other: 1 }), Response.json({ pins: [{ cid: 'not a cid' }] }), new Response('not json')]) {
      const pins = createKeptPins({ fetch: async () => answer, endpoint: NODE })
      await expect(pins.rootsOf('space-a', new AbortController().signal)).rejects.toMatchObject({ failure: 'unavailable' })
    }
  })
})
