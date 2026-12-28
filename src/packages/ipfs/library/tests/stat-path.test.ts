import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { identity } from 'multiformats/hashes/identity'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import { BlockSource } from '../blockstore.js'
import { GatewayPool } from '../../../../protocols/gateways/gateways.js'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { DEFAULT_LIMITS } from '../limits.js'
import { statPath } from '../stat-path.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import type { Dag } from './dag.test-helpers.js'

const signal = new AbortController().signal
const BIG = new Uint8Array(700_000).map((_, i) => (i * 31) % 251)

const withIndex = await buildDag({ 'index.html': '<h1>site</h1>', 'big.bin': BIG, 'sub/inner.txt': 'inner', 'sub/deeper/leaf.txt': 'leaf' })
const withoutIndex = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee' })

function sourceOf (d: Dag, tamper?: string): BlockSource {
  const gateways = fakeGateways(d.blocks)
  if (tamper !== undefined) gateways.tamper(tamper)
  return new BlockSource(gateways.fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)
}

const statOf = async (d: Dag, path: string) => await statPath(sourceOf(d), d.root, path, signal, () => {})
/** Every block of the DAG: what a folder's cumulative size adds up to when each link states the size of what it links. */
const wholeSize = (d: Dag): number => [...d.blocks.values()].reduce((sum, block) => sum + block.length, 0)

describe('what a path of verified content is', () => {
  it('says a folder with an index.html is a folder, with its cumulative size, and not the index it serves', async () => {
    expect(await statOf(withIndex, '/')).toEqual({ kind: 'directory', size: wholeSize(withIndex) })
    expect(await statOf(withIndex, '/index.html')).toEqual({ kind: 'file', size: 13 })
  })

  it('says a folder with no index.html is a folder, which a read of it refuses', async () => {
    expect(await statOf(withoutIndex, '/')).toEqual({ kind: 'directory', size: wholeSize(withoutIndex) })
  })

  it('answers a file in a folder, and a folder below the root, by its path, with the slash form and without', async () => {
    expect(await statOf(withIndex, '/big.bin')).toEqual({ kind: 'file', size: BIG.length })
    expect(await statOf(withIndex, '/sub/deeper/leaf.txt')).toEqual({ kind: 'file', size: 4 })
    const sub = await statOf(withIndex, '/sub')
    expect(sub.kind).toBe('directory')
    expect(await statOf(withIndex, '/sub/')).toEqual(sub)
    // sub holds inner.txt, deeper and deeper's leaf: its own block, the two folders' and the two files'.
    expect(sub.size).toBeGreaterThan(9)
    expect(sub.size).toBeLessThan(wholeSize(withIndex) - BIG.length)
  })

  it('answers a folder of many files, one that is split into shards, with the size of every block under it', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 60; i++) files[`entry-${String(i).padStart(3, '0')}.txt`] = `body ${String(i)}`
    const sharded = await buildDag(files, { shardSplitThresholdBytes: 1 })
    expect(await statOf(sharded, '/')).toEqual({ kind: 'directory', size: wholeSize(sharded) })
    expect(await statOf(sharded, '/entry-042.txt')).toEqual({ kind: 'file', size: 'body 42'.length })
  })

  it('answers a root that is itself a file, a raw leaf or a file of many blocks, by its own size', async () => {
    const one = await buildDag({ 'a.txt': 'hello' }, { wrapWithDirectory: false })
    expect(await statOf(one, '/')).toEqual({ kind: 'file', size: 5 })
    const many = await buildDag({ 'big.bin': BIG }, { wrapWithDirectory: false })
    expect(await statOf(many, '/')).toEqual({ kind: 'file', size: BIG.length })
    const bytes = new TextEncoder().encode('a raw leaf')
    const leaf = CID.createV1(raw.code, await sha256.digest(bytes))
    const alone: Dag = { root: leaf, blocks: new Map([[leaf.toString(), bytes]]) }
    expect(await statOf(alone, '/')).toEqual({ kind: 'file', size: bytes.length })
  })

  it('measures a folder whose block is carried in its content id, which no source is asked for', async () => {
    const bytes = new TextEncoder().encode('x')
    const leaf = CID.createV1(raw.code, await sha256.digest(bytes))
    const block = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('x', 1, leaf)]))
    const inline: Dag = { root: CID.createV1(dagPb.code, identity.digest(block)), blocks: new Map([[leaf.toString(), bytes]]) }
    expect(await statOf(inline, '/')).toEqual({ kind: 'directory', size: block.length + 1 })
  })

  it('reads the folder\'s own block and no file: a folder is measured with the blocks of its path', async () => {
    const gateways = fakeGateways(withIndex.blocks)
    const source = new BlockSource(gateways.fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)
    await statPath(source, withIndex.root, '/', signal, () => {})
    expect(gateways.requests).toHaveLength(1)
  })

  it('throws not-found for a path that is not in the content, one that names a file below a file, and one that cannot name a child of the root', async () => {
    await expect(statOf(withIndex, '/nowhere')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(statOf(withIndex, '/index.html/below')).rejects.toMatchObject({ failure: 'not-found' })
    await expect(statOf(withIndex, '/sub/../sub')).rejects.toBeInstanceOf(ResolutionError)
    await expect(statOf(withIndex, 'sub')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('fails as unverifiable, not as an answer, when the block it reads does not match its CID', async () => {
    await expect(statPath(sourceOf(withIndex, withIndex.root.toString()), withIndex.root, '/', signal, () => {})).rejects.toMatchObject({ failure: 'unverifiable' })
  })
})
