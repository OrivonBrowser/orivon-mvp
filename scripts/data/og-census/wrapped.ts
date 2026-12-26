import { decodeAbiParameters } from 'viem'
import type { Hex } from 'viem'
import { censusWrappedEntryOf } from '../../../src/packages/og/integration/census.js'
import type { WrappedEntry } from '../../../src/packages/og/integration/census.js'
import type { Log } from '../../../src/packages/og/integration/chain.js'
import { ZERO_WORD, sameAddress } from '../../../src/packages/og/integration/hex.js'
import { keyOf, nodeOf, ogNameFromHost } from '../../../src/packages/og/integration/name.js'
import type { OgName } from '../../../src/packages/og/integration/name.js'
import { limoLogsOf } from '../../../src/packages/og/integration/og-logs.js'
import { DEPLOY_BLOCKS, LIMO_RESOLVER, LIMO_WRAPPER, OG_CONTENT_KEY, FORWARD_KEY, TOPICS } from '../../../src/packages/og/integration/pins.js'
import { readName } from '../../../src/packages/og/integration/state.js'
import type { Say } from './cut.js'
import { splitByKey } from './logs.js'
import type { CutChain } from './rpc.js'

// The names of the OG.LIMO wrapper at one block, roots and sub-names: every node it ever issued, from the full name its `NameWrapped`
// log carries, and what the resolver's own rule makes of each that has a record there (`censusWrappedEntryOf`). One read of the wrapper
// and the OG Resolver by address serves every node, split by the node in each log's second topic.

export interface LimoShared {
  /** Every node the wrapper issued, whether or not it has an entry. */
  readonly nodes: readonly Hex[]
  readonly logs: ReadonlyMap<string, readonly Log[]>
  readonly wrapped: readonly Log[]
}

const isNameWrapped = (log: Log): boolean => sameAddress(log.address, LIMO_WRAPPER) && log.topics[0]?.toLowerCase() === TOPICS.nameWrapped

export async function limoShared (chain: CutChain, block: number, say: Say): Promise<LimoShared> {
  const logs = await chain.getLogs({ address: [LIMO_WRAPPER, LIMO_RESOLVER], fromBlock: DEPLOY_BLOCKS.limo, toBlock: block })
  const wrapped = logs.filter(isNameWrapped)
  const nodes = [...new Set(wrapped.map((log) => (log.topics[1] ?? '').toLowerCase() as Hex))].sort()
  say(`${String(logs.length)} logs of the OG.LIMO wrapper and resolver from block ${String(DEPLOY_BLOCKS.limo)}, ${String(nodes.length)} names ever issued`)
  return { nodes, logs: splitByKey(logs, nodes), wrapped }
}

/** The name a `NameWrapped` log carries, or null for one the resolver does not answer or whose node is not the log's. */
function nameOf (log: Log): OgName | null {
  try {
    const [text] = decodeAbiParameters([{ type: 'string' }], log.data)
    const name = ogNameFromHost(text)
    return name.name === text && nodeOf(name.path) === log.topics[1]?.toLowerCase() ? name : null
  } catch {
    return null
  }
}

/** The entry of each name that has, at `block`, an owner and a record: the registry's slot (a root) or one of the two resolver texts. */
export async function wrappedEntries (chain: CutChain, block: number, shared: LimoShared, say: Say): Promise<Record<string, WrappedEntry>> {
  const names = new Map<string, OgName>()
  let refused = 0
  for (const log of shared.wrapped) {
    const name = nameOf(log)
    if (name === null) refused++
    else names.set(name.path, name)
  }
  if (refused > 0) say(`${String(refused)} NameWrapped logs carry a name the resolver does not answer`)
  const entries: Record<string, WrappedEntry> = {}
  for (const path of [...names.keys()].sort()) {
    const { root, subs } = names.get(path) as OgName
    const reads = await readName(chain, keyOf(root), block, [], subs)
    const texts = [OG_CONTENT_KEY, FORWARD_KEY].filter((key) => (reads.limo?.texts[key] ?? '') !== '')
    const slot = subs.length === 0 && reads.registryContent !== null && reads.registryContent !== ZERO_WORD
    if (!slot && texts.length === 0) continue
    const entry = censusWrappedEntryOf(reads, { setText: [], newController: [], registryChanged: [], wrapperTransfers: [], limo: limoLogsOf(shared.logs.get(nodeOf(path).toLowerCase()) ?? []) })
    if (entry === null) continue
    entries[path] = entry
    say(`${path} (OG.LIMO wrapper): ${[...Object.keys(entry.texts), ...(entry.legacyContent === null ? [] : ['slot written through the wrapper'])].join(', ')}`)
  }
  say(`${String(Object.keys(entries).length)} names of the OG.LIMO wrapper with a record`)
  return entries
}
