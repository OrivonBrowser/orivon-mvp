// What the code of a site reads of IPFS through the node's page: one file, the entries of a folder or a stat, every block checked, in the space the browser stamped for the site, over the node's
// endpoint and no other source. The claims are the ones the host's reads of a principal's code held before the page answered them.
import { describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../library/tests/dag.test-helpers.js'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import type { EntryStat } from '../../../../protocols/resolution/folder.js'
import { MAX_CODE_READ_BYTES } from '../../../../protocols/verifier-host/protocol.js'
import type { CodeReply } from '../../../../protocols/verifier-host/protocol.js'
import { MAX_MOUNTS, MAX_MOUNTS_PER_SPACE, MountGate, createReads, pathRefusal } from '../read.js'
import { PARTITION_HEADER } from '../protocol.js'
import { createNodeReader } from '../node-reader.js'

const NODE = 'http://localhost:24451'
const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)
/** The waits the reader's gatherer gives up after: a node that cannot serve is found out at once. */
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 20_000 }
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)

const file = await buildDag({ 'a.txt': 'hello' }, { wrapWithDirectory: false })
const folder = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee', 'big.bin': new Uint8Array(2000).fill(7) })
const site = await buildDag({ 'index.html': '<h1>site</h1>', 'docs/b.txt': 'bee' })
const blocks = new Map([...file.blocks, ...folder.blocks, ...site.blocks])
const sizeOfDag = (of: Map<string, Uint8Array>): number => [...of.values()].reduce((sum, block) => sum + block.length, 0)

function world () {
  const gateways = fakeGateways(blocks)
  const keys: Array<string | undefined> = []
  const origins = new Set<string>()
  const fetch: Fetch = async (url, init) => {
    origins.add(new URL(url).origin)
    keys.push(init.headers[PARTITION_HEADER])
    return await gateways.fetch(url, init)
  }
  const reader = createNodeReader(fetch, NODE, FAST)
  return { gateways, keys, origins, reads: createReads({ reader }) }
}

const failure = (reply: CodeReply<object>): { failure: string, reason: string } => {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('an IPFS read for the code of a site', () => {
  it('returns the bytes of a file of the content, from a path or from a root that is itself a file', async () => {
    const { reads } = world()
    const inFolder = await reads.get(SPACE, folder.root.toString(), 'docs/b.txt', MAX_CODE_READ_BYTES)
    expect(inFolder.ok && text(inFolder.bytes)).toBe('bee')
    const alone = await reads.get(SPACE, file.root.toString(), undefined, MAX_CODE_READ_BYTES)
    expect(alone.ok && text(alone.bytes)).toBe('hello')
  })

  it('refuses a block that fails its hash, and says the source lied', async () => {
    const { reads, gateways } = world()
    gateways.tamper(file.root.toString())
    expect(failure(await reads.get(SPACE, file.root.toString(), undefined, MAX_CODE_READ_BYTES))).toMatchObject({ failure: 'unverifiable' })
  })

  it('refuses a file past the limit, whether its size is declared or not', async () => {
    const { reads } = world()
    expect(failure(await reads.get(SPACE, folder.root.toString(), 'big.bin', 1000))).toMatchObject({ failure: 'limit' })
    expect((await reads.get(SPACE, folder.root.toString(), 'big.bin', 2000)).ok).toBe(true)
  })

  it('says a missing path is not found, and a folder is not a file', async () => {
    const { reads } = world()
    expect(failure(await reads.get(SPACE, folder.root.toString(), 'nothing.txt', MAX_CODE_READ_BYTES))).toMatchObject({ failure: 'not-found' })
    expect(failure(await reads.get(SPACE, folder.root.toString(), undefined, MAX_CODE_READ_BYTES))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('folder') })
  })

  it('asks the node in the space it was given and no other, and never anything but the node', async () => {
    const { reads, keys, origins } = world()
    await reads.get(SPACE, folder.root.toString(), 'a.txt', MAX_CODE_READ_BYTES)
    await reads.get(OTHER, folder.root.toString(), 'a.txt', MAX_CODE_READ_BYTES)
    expect(new Set(keys)).toEqual(new Set([SPACE, OTHER]))
    expect([...origins]).toEqual([NODE])
  })

  it('reads a public gateway never: a node that cannot serve ends the read, whatever else is named', async () => {
    const { reads, gateways, origins } = world()
    gateways.failing.add(NODE)
    expect((await reads.get(SPACE, folder.root.toString(), 'a.txt', MAX_CODE_READ_BYTES)).ok).toBe(false)
    expect([...origins]).toEqual([NODE])
  })

  it('takes a path spelled from the root, and refuses one with an empty segment or a dot segment before asking anyone', async () => {
    const { reads, gateways } = world()
    const rooted = await reads.get(SPACE, folder.root.toString(), '/docs/b.txt', MAX_CODE_READ_BYTES)
    expect(rooted.ok && text(rooted.bytes)).toBe('bee')
    gateways.requests.length = 0
    expect(failure(await reads.get(SPACE, folder.root.toString(), 'docs//b.txt', MAX_CODE_READ_BYTES)).failure).toBe('refused')
    expect(failure(await reads.get(SPACE, folder.root.toString(), 'docs/../a.txt', MAX_CODE_READ_BYTES)).failure).toBe('refused')
    expect(gateways.requests).toEqual([])
  })

  it('reads for a caller that serves no site, with no space for the node to keep anything in', async () => {
    const { reads, keys } = world()
    expect((await reads.get(undefined, file.root.toString(), undefined, MAX_CODE_READ_BYTES)).ok).toBe(true)
    expect(keys.every((key) => key === undefined)).toBe(true)
  })

  it('stops its fetches at once when the caller leaves, and answers that the work stopped', async () => {
    const { reads, gateways } = world()
    gateways.hanging.add(NODE)
    const stopped = new AbortController()
    const reading = reads.get(SPACE, folder.root.toString(), 'a.txt', MAX_CODE_READ_BYTES, stopped.signal)
    stopped.abort()
    expect(failure(await reading)).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('stopped') })
  })
})

describe('an IPFS folder listing for the code of a site', () => {
  it('lists the entries of the content\'s root and of a folder below it, each typed, and answers a file with no entries', async () => {
    const { reads } = world()
    const root = await reads.folder(SPACE, folder.root.toString(), undefined)
    expect(root.ok && root.kind).toBe('folder')
    expect(root.ok && root.entries.map((entry) => [entry.name, entry.kind]).sort()).toEqual([['a.txt', 'file'], ['big.bin', 'file'], ['docs', 'folder']])
    expect(root.ok && root.entries.find((entry) => entry.name === 'big.bin')?.size).toBe(2000)
    const docs = await reads.folder(SPACE, folder.root.toString(), '/docs')
    expect(docs.ok && docs.entries).toEqual([{ name: 'b.txt', kind: 'file', size: 3 }])
    expect(await reads.folder(SPACE, folder.root.toString(), 'docs/b.txt')).toEqual({ ok: true, kind: 'file', entries: [], more: false })
    expect(await reads.folder(SPACE, file.root.toString(), undefined)).toEqual({ ok: true, kind: 'file', entries: [], more: false })
  })

  it('says a missing path is not found, and a block that fails its hash is the source lying', async () => {
    const { reads } = world()
    expect(await reads.folder(SPACE, folder.root.toString(), 'nothing')).toMatchObject({ ok: false, failure: 'not-found' })
    const lied = world()
    lied.gateways.tamper(folder.root.toString())
    expect(await lied.reads.folder(SPACE, folder.root.toString(), undefined)).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('refuses a space that is no stamp, a CID that is not base32 CIDv1 and a path with a dot segment, before any source is asked', async () => {
    const { reads, gateways } = world()
    expect((await reads.folder(SPACE, folder.root.toString(), undefined)).ok).toBe(true)
    gateways.requests.length = 0
    for (const [space, cid, path] of [['https://app.example', folder.root.toString(), undefined], [SPACE, 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', undefined], [SPACE, folder.root.toString(), 'docs/../a.txt'], [SPACE, folder.root.toString(), 'docs//b.txt']] as const) {
      expect(await reads.folder(space, cid, path)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(gateways.requests).toEqual([])
  })
})

describe('an IPFS stat for the code of a site', () => {
  it('says a folder is a folder with its cumulative size, whether it holds an index.html or not, and a file is a file with its size', async () => {
    const { reads } = world()
    expect(await reads.stat(SPACE, folder.root.toString(), undefined)).toEqual({ ok: true, kind: 'directory', size: sizeOfDag(folder.blocks) })
    expect(await reads.stat(SPACE, site.root.toString(), undefined)).toEqual({ ok: true, kind: 'directory', size: sizeOfDag(site.blocks) })
    expect(await reads.stat(SPACE, site.root.toString(), '/index.html')).toEqual({ ok: true, kind: 'file', size: 13 })
    expect(await reads.stat(SPACE, folder.root.toString(), 'big.bin')).toEqual({ ok: true, kind: 'file', size: 2000 })
    expect(await reads.stat(SPACE, file.root.toString(), undefined)).toEqual({ ok: true, kind: 'file', size: 5 })
    const docs: CodeReply<EntryStat> = await reads.stat(SPACE, folder.root.toString(), '/docs')
    expect(docs.ok && docs.kind).toBe('directory')
  })

  it('says a missing path is not found, and a block that fails its hash is the source lying', async () => {
    const { reads } = world()
    expect(await reads.stat(SPACE, folder.root.toString(), 'nothing')).toMatchObject({ ok: false, failure: 'not-found' })
    const lied = world()
    lied.gateways.tamper(folder.root.toString())
    expect(await lied.reads.stat(SPACE, folder.root.toString(), undefined)).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('refuses a space that is no stamp, a CID that is not base32 CIDv1 and a path with a dot segment, before any source is asked', async () => {
    const { reads, gateways } = world()
    gateways.requests.length = 0
    for (const [space, cid, path] of [['https://app.example', folder.root.toString(), undefined], [SPACE, 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', undefined], [SPACE, folder.root.toString(), 'docs/../a.txt'], [SPACE, folder.root.toString(), 'docs//b.txt']] as const) {
      expect(await reads.stat(space, cid, path)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(gateways.requests).toEqual([])
  })

  it('measures a file by reading it where the mount cannot say, and refuses a folder it can only list', async () => {
    const body = new TextEncoder().encode('seven b')
    const open = async (path: string) => path === '/' ? { servedPath: '/', size: 0, listing: true as const, body: (async function * () { yield new Uint8Array(0) })() } : { servedPath: path, size: body.length, body: (async function * () { yield body })() }
    const reads = createReads({ reader: { mount: async () => ({ open }) as never } })
    expect(await reads.stat(SPACE, folder.root.toString(), 'docs/b.txt')).toEqual({ ok: true, kind: 'file', size: 7 })
    expect(await reads.stat(SPACE, folder.root.toString(), undefined)).toMatchObject({ ok: false, failure: 'refused', reason: expect.stringContaining('folder') })
  })
})

describe('the fairness of a site\'s reads', () => {
  it('lets a space hold half of the mounts: its seventeenth waits behind its sixteen, and another space is served at once', async () => {
    const gate = new MountGate()
    const held: Array<() => void> = []
    const started: string[] = []
    const wait = (name: string) => async (): Promise<void> => { started.push(name); await new Promise<void>((resolve) => { held.push(resolve) }) }
    const signal = new AbortController().signal
    const own = Array.from({ length: MAX_MOUNTS_PER_SPACE + 1 }, (_, at) => gate.run(SPACE, wait(`own${String(at)}`), signal))
    const other = gate.run(OTHER, wait('other'), signal)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(started).toEqual([...Array.from({ length: MAX_MOUNTS_PER_SPACE }, (_, at) => `own${String(at)}`), 'other'])
    expect(MAX_MOUNTS).toBe(2 * MAX_MOUNTS_PER_SPACE)
    for (const release of held.splice(0)) release()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(started).toContain(`own${String(MAX_MOUNTS_PER_SPACE)}`)
    for (const release of held.splice(0)) release()
    await Promise.all([...own, other])
  })
})

describe('the checks a read makes before it asks anyone', () => {
  it('accepts a path without dot segments, controls or a query', () => {
    expect(pathRefusal(undefined)).toBeUndefined()
    expect(pathRefusal('docs/b.txt')).toBeUndefined()
    expect(pathRefusal('/docs/b.txt')).toBeUndefined()
    for (const path of ['docs/../a', './a', 'docs//b', 'a?x=1', 'a#frag', 'a\\b', 'a\u0000b', 'x'.repeat(1025)]) expect(pathRefusal(path)).toBeDefined()
  })
})
