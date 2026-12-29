import type { Log } from '../../../src/packages/og/integration/chain.js'
import { CHILD_RECORDS_FLOOR, DEPLOY_BLOCKS, LIMO_RESOLVER, LIMO_WRAPPER, PROXY, REGISTRY, TOPICS } from '../../../src/packages/og/integration/pins.js'
import type { SharedLogs, Say } from './cut.js'
import { CHUNK_BLOCKS, sameLogs } from './logs.js'
import type { CutChain, WideFilter } from './rpc.js'

// The check on each read that serves every name: a sample of its ranges is read again name by name, with the filter one name alone
// would be read with, and the two must be the same logs. The sample holds every range that has a log of a name and some that have none.

/** Ranges to read besides those with a log. */
const EXTRA_RANGES = 60

/**
 * The ranges to check: every one in `mustHave`, then others drawn by a fixed generator until `extra` more are chosen (or all are),
 * in order. The same inputs always give the same sample.
 */
export function sampleRanges (total: number, mustHave: ReadonlySet<number>, extra: number = EXTRA_RANGES, seed = 12345): number[] {
  const sample = new Set(mustHave)
  const goal = Math.min(total, mustHave.size + extra)
  let state = seed
  while (sample.size < goal) {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    sample.add(state % total)
  }
  return [...sample].sort((a, b) => a - b)
}

/** One name's part of a shared read: what it is called, the filter it would be read with alone and what the shared read gave it. */
interface Alone { readonly name: string, readonly filter: Pick<WideFilter, 'address' | 'topics'>, readonly together: readonly Log[] }

/** One shared read: the block it starts at and the names it serves. */
interface Shared { readonly floor: number, readonly names: readonly Alone[] }

const sharedReads = (shared: SharedLogs): Shared[] => [
  { floor: DEPLOY_BLOCKS.registry, names: shared.keys.map((key) => ({ name: key, filter: { address: [REGISTRY, PROXY], topics: [null, key] }, together: shared.logs.get(key.toLowerCase()) ?? [] })) },
  { floor: DEPLOY_BLOCKS.limo, names: (shared.limo?.nodes ?? []).map((node) => ({ name: `node ${node}`, filter: { address: [LIMO_WRAPPER, LIMO_RESOLVER], topics: [null, node] }, together: shared.limo?.logs.get(node) ?? [] })) },
  { floor: CHILD_RECORDS_FLOOR, names: (shared.children?.reads ?? []).map((read) => ({ name: `registrar ${read.registrar} label ${read.label}`, filter: { address: read.registrar, topics: [TOPICS.recordChanged, read.label] }, together: shared.children?.logs.get(read.id) ?? [] })) }
]

/** @returns how many name-and-range reads differed from one shared read */
async function validateOne (chain: CutChain, { floor, names }: Shared, block: number, say: Say): Promise<number> {
  if (names.length === 0 || block < floor) return 0
  const rangeOf = (blockNumber: number): number => Math.floor((blockNumber - floor) / CHUNK_BLOCKS)
  const withLogs = new Set(names.flatMap(({ together }) => together.map((log) => rangeOf(log.blockNumber))))
  const ranges = sampleRanges(rangeOf(block) + 1, withLogs)
  say(`validating: ${String(ranges.length)} ranges from block ${String(floor)} (${String(withLogs.size)} with a log of a name), ${String(names.length)} names each`)
  let different = 0
  for (const index of ranges) {
    const fromBlock = floor + index * CHUNK_BLOCKS
    const toBlock = Math.min(fromBlock + CHUNK_BLOCKS - 1, block)
    for (const { name, filter, together } of names) {
      const alone = await chain.getLogs({ ...filter, fromBlock, toBlock })
      const shared = together.filter((log) => log.blockNumber >= fromBlock && log.blockNumber <= toBlock)
      if (!sameLogs(alone, shared)) {
        different++
        say(`MISMATCH ${name} blocks ${String(fromBlock)}-${String(toBlock)}: ${String(alone.length)} logs read alone, ${String(shared.length)} read together`)
      }
    }
  }
  return different
}

/** @returns how many name-and-range reads differed from the shared reads */
export async function validateShared (chain: CutChain, shared: SharedLogs, block: number, say: Say): Promise<number> {
  let different = 0
  for (const one of sharedReads(shared)) different += await validateOne(chain, one, block, say)
  say(different === 0 ? 'validation: the shared read equals the per-name read on every sampled range' : `validation: ${String(different)} differences`)
  return different
}
