import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { describe, expect, it } from 'vitest'
import { GatewayPool } from '../../../../protocols/gateways/gateways.js'
import { BlockSource } from '../blockstore.js'
import { folderEntries } from '../folder-entries.js'
import { DEFAULT_LIMITS } from '../limits.js'
import { openPath } from '../unixfs.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import type { Dag } from './dag.test-helpers.js'

const signal = new AbortController().signal
const sourceOf = (dag: Dag): BlockSource => new BlockSource(fakeGateways(dag.blocks).fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)

async function text (dag: Dag, path: string): Promise<string> {
  const file = await openPath(sourceOf(dag), dag.root, path, undefined, signal, () => {})
  const parts: Uint8Array[] = []
  for await (const chunk of file.body) parts.push(chunk)
  return new TextDecoder().decode(Buffer.concat(parts))
}

/** A sharded folder built by hand: one shard of `fanout` that lists `names`, each a link to one small file. */
async function shard (fanout: bigint, names: readonly string[], blocks = new Map<string, Uint8Array>()): Promise<Dag> {
  const body = new TextEncoder().encode('x')
  const leaf = CID.createV1(0x55, await sha256.digest(body))
  blocks.set(leaf.toString(), body)
  const data = new UnixFS({ type: 'hamt-sharded-directory', data: new Uint8Array([1]), fanout, hashType: 0x22n }).marshal()
  const bytes = dagPb.encode(dagPb.createNode(data, names.map((name) => dagPb.createLink(name, 1, leaf))))
  const root = CID.createV1(0x70, await sha256.digest(bytes))
  blocks.set(root.toString(), bytes)
  return { root, blocks }
}

describe('a path through a sharded folder', () => {
  it('finds every file of one several shards deep, and says a name it lacks is not there', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 1500; i++) files[`file-${String(i)}.txt`] = `body ${String(i)}`
    const dag = await buildDag(files, { shardSplitThresholdBytes: 1 })
    for (let i = 0; i < 1500; i += 37) expect(await text(dag, `/file-${String(i)}.txt`)).toBe(`body ${String(i)}`)
    await expect(text(dag, '/file-1500.txt')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('answers the folder below it as any folder is', async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 40; i++) files[`dir-${String(i)}/index.html`] = `page ${String(i)}`
    const dag = await buildDag(files, { shardSplitThresholdBytes: 1 })
    expect(await text(dag, '/dir-7/')).toBe('page 7')
    expect(await text(dag, '/dir-31/index.html')).toBe('page 31')
  })

  it.each([0n, 1n, 2n, 100n, 2048n, 1n << 40n])('is refused where the folder states a fan-out of %s, which no folder uses', async (fanout) => {
    const dag = await shard(fanout, ['00one', '00two'])
    await expect(text(dag, '/one')).rejects.toMatchObject({ failure: 'unsupported' })
    await expect(folderEntries(sourceOf(dag), dag.root, '/one', signal, () => {})).rejects.toMatchObject({ failure: 'unsupported' })
  })

  it('ends where the hash of the name has no more bits, however many shards lie below', async () => {
    const blocks = new Map<string, Uint8Array>()
    let below: CID | undefined
    for (let depth = 0; depth < 40; depth++) {
      const data = new UnixFS({ type: 'hamt-sharded-directory', data: new Uint8Array([1]), fanout: 256n, hashType: 0x22n }).marshal()
      const links = below === undefined ? [] : Array.from({ length: 256 }, (_, i) => dagPb.createLink(i.toString(16).toUpperCase().padStart(2, '0'), 1, below as CID))
      const bytes = dagPb.encode(dagPb.createNode(data, links))
      below = CID.createV1(0x70, await sha256.digest(bytes))
      blocks.set(below.toString(), bytes)
    }
    const gateways = fakeGateways(blocks)
    const source = new BlockSource(gateways.fetch, new GatewayPool(['https://a.gateway'], 4), DEFAULT_LIMITS)
    await expect(openPath(source, below as CID, '/absent', undefined, signal, () => {})).rejects.toMatchObject({ failure: 'not-found' })
    expect(new Set(gateways.requests).size).toBeLessThanOrEqual(12)
  })
})
