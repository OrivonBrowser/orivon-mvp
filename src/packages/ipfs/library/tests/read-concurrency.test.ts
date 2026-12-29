// How many block reads a reader of the node on this computer has open at once, counted by a stand-in that answers each after 100 ms.
import { describe, expect, it } from 'vitest'
import { fixedSize } from 'ipfs-unixfs-importer/chunker'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { ipfsContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import { createIpfsGatherer } from '../gatherer.js'
import { memorySequenceStore } from '../ipns.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'

const NODE = 'http://127.0.0.1:20123'
const CHUNKS = 64

/** A file of `CHUNKS` distinct blocks, told apart from another by `seed`. */
const fileOf = async (seed: number) => await buildDag({ 'index.html': Array.from({ length: CHUNKS }, (_, at) => `${String(seed)}-${String(at)}`.padStart(8, '0')).join('') }, { chunker: fixedSize({ chunkSize: 8 }) })
const files = await Promise.all([0, 1, 2, 3].map(fileOf))
const blocks = new Map(files.flatMap((file) => [...file.blocks]))

/** A node that answers after 100 ms and counts its open requests, per partition header and in all. */
function slowNode (): { fetch: ReturnType<typeof fakeGateways>['fetch'], peak: (partition: string) => number } {
  const gw = fakeGateways(blocks)
  const open = new Map<string, number>()
  const peaks = new Map<string, number>()
  const fetch: typeof gw.fetch = async (url, init) => {
    const who = init.headers['x-test-partition'] ?? ''
    open.set(who, (open.get(who) ?? 0) + 1)
    peaks.set(who, Math.max(peaks.get(who) ?? 0, open.get(who)!))
    try {
      await new Promise((resolve) => setTimeout(resolve, 100))
      return await gw.fetch(url, init)
    } finally {
      open.set(who, open.get(who)! - 1)
    }
  }
  return { fetch, peak: (partition) => peaks.get(partition) ?? 0 }
}

describe('the block reads a reader of the node holds open', () => {
  const run = async (reads: ReadonlyArray<{ partition: string, file: number }>): Promise<ReturnType<typeof slowNode>> => {
    const node = slowNode()
    const gatherer = createIpfsGatherer({ fetch: node.fetch, gateways: [NODE], resolveTxt: async () => [], ipnsSequences: memorySequenceStore(), localNode: true, storeKey: { header: 'x-test-partition', key: (partition) => partition } })
    await Promise.all(reads.map(async ({ partition, file }) => {
      const records: NameRecord[] = [{ type: 'contenthash', pointer: ipfsContent(files[file]!.root.toString()), provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }]
      const site = await gatherer.mount('a.eth', records, undefined, partition)
      let bytes = 0
      for await (const chunk of (await site.open('/index.html')).body) bytes += chunk.length
      expect(bytes).toBe(CHUNKS * 8)
    }))
    return node
  }

  it('reads one file of 64 blocks eight ahead', async () => {
    const node = await run([{ partition: 'one', file: 0 }])
    expect(node.peak('one')).toBe(8)
  }, 20_000)

  it('reads three such files of one site with sixteen open, and a second site still gets its own sixteen', async () => {
    const node = await run([0, 1, 2].map((file) => ({ partition: 'one', file })).concat([1, 2, 3].map((file) => ({ partition: 'two', file }))))
    expect(node.peak('one')).toBe(16)
    expect(node.peak('two')).toBe(16)
  }, 30_000)
})
