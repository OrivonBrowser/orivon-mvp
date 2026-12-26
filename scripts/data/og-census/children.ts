import { decodeFunctionResult, encodeFunctionData, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { censusChildEntryOf } from '../../../src/packages/og/integration/census.js'
import type { ChildEntry } from '../../../src/packages/og/integration/census.js'
import type { Log } from '../../../src/packages/og/integration/chain.js'
import { ZERO_WORD, sameAddress } from '../../../src/packages/og/integration/hex.js'
import { keyOf, ogNameFromHost } from '../../../src/packages/og/integration/name.js'
import { childRecordsOf } from '../../../src/packages/og/integration/og-logs.js'
import { CHILD_RECORDS_FLOOR, TOPICS } from '../../../src/packages/og/integration/pins.js'
import { childCodeOk, readName, readTogether } from '../../../src/packages/og/integration/state.js'
import type { Say } from './cut.js'
import { labelOfKey, textOfKey, transfersOf } from './names.js'
import type { CutChain } from './rpc.js'

// The sub-names of names in the 2022 wrapper at one block. No list of child registrars exists, so every `RecordChanged` log since
// `CHILD_RECORDS_FLOOR` is read whatever contract emitted it, and an emitter counts only when it is a registrar the resolver reads: its
// code is one of the pinned two, the parent it says it serves is held by the 2022 wrapper, and that parent's `register` slot holds it.

/** The records of one label in one registrar. */
export interface ChildRead { readonly id: string, readonly registrar: Address, readonly label: Hex }

export interface ChildShared {
  readonly reads: readonly ChildRead[]
  /** By `ChildRead.id`. */
  readonly logs: ReadonlyMap<string, readonly Log[]>
}

const registrarAbi = parseAbi(['function parent() view returns (bytes32)'])

async function recordsSince (chain: CutChain, block: number, say: Say): Promise<ChildShared> {
  const found = await chain.getLogs({ topics: [TOPICS.recordChanged], fromBlock: CHILD_RECORDS_FLOOR, toBlock: block })
  const reads = new Map<string, ChildRead>()
  const logs = new Map<string, Log[]>()
  for (const log of found) {
    const registrar = log.address.toLowerCase() as Address
    const label = (log.topics[1] ?? '').toLowerCase() as Hex
    const id = `${registrar}:${label}`
    reads.set(id, { id, registrar, label })
    logs.set(id, [...logs.get(id) ?? [], log])
  }
  say(`${String(found.length)} RecordChanged logs from block ${String(CHILD_RECORDS_FLOOR)}, on ${String(reads.size)} labels of ${String(new Set(found.map((log) => log.address.toLowerCase())).size)} contracts`)
  return { reads: [...reads.keys()].sort().map((id) => reads.get(id) as ChildRead), logs }
}

/** The key each contract of a pinned code says it serves; a contract of other code is not asked. */
async function parentsOf (chain: CutChain, addresses: readonly Address[], block: number, say: Say): Promise<Map<Address, Hex>> {
  const registrars: Address[] = []
  for (const address of addresses) {
    if (childCodeOk(await chain.getCode(address, block))) registrars.push(address)
    else say(`${address}: not a child registrar this resolver reads (its code is neither pinned one)`)
  }
  const parents = new Map<Address, Hex>()
  if (registrars.length === 0) return parents
  const answers = await readTogether(chain, registrars.map((to) => ({ to, data: encodeFunctionData({ abi: registrarAbi, functionName: 'parent' }) })), block)
  answers.forEach((data, index) => {
    const address = registrars[index] as Address
    try {
      if (data !== null) parents.set(address, decodeFunctionResult({ abi: registrarAbi, functionName: 'parent', data }))
    } catch {
      say(`${address}: says no parent`)
    }
  })
  return parents
}

/** The sub-name `label` under `parent`, or null for one that is not a name the resolver answers. */
function subNameOf (label: Hex, parent: Hex): { path: string, sub: string } | null {
  const sub = textOfKey(label)
  const root = labelOfKey(parent)
  if (sub === null || root === null) return null
  try {
    const name = ogNameFromHost(`${sub}.${root}.og`)
    return name.path === `${sub}.${root}` && name.subs.length === 1 && keyOf(sub) === label ? { path: name.path, sub } : null
  } catch {
    return null
  }
}

/** The entry of each sub-name with content at `block` in the registrar its parent has. */
export async function childEntries (chain: CutChain, block: number, say: Say): Promise<{ children: Record<string, ChildEntry>, shared: ChildShared }> {
  const shared = await recordsSince(chain, block, say)
  const parents = await parentsOf(chain, [...new Set(shared.reads.map((read) => read.registrar))], block, say)
  const entries = new Map<string, ChildEntry>()
  for (const { id, registrar, label } of shared.reads) {
    const parent = parents.get(registrar)
    if (parent === undefined) continue
    const name = subNameOf(label, parent)
    if (name === null) {
      say(`${registrar} label ${label}: no sub-name the resolver answers`)
      continue
    }
    const reads = await readName(chain, parent, block, [], [name.sub])
    const child = reads.child
    // `censusChildEntryOf` asks for a parent the 2022 wrapper holds; that the parent's registrar is this one, and holds content, is asked here.
    if (child === undefined || !sameAddress(child.registrar, registrar) || child.parent?.toLowerCase() !== parent || child.content === null || child.content === ZERO_WORD) {
      say(`${name.path}: ${registrar} is not its parent's registrar, or holds nothing for it`)
      continue
    }
    const entry = censusChildEntryOf(parent, reads, { setText: [], newController: [], registryChanged: [], wrapperTransfers: await transfersOf(chain, reads.nameToId, block), childRecords: childRecordsOf(shared.logs.get(id) ?? []) })
    if (entry === null) continue
    entries.set(name.path, entry)
    say(`${name.path} (child registrar): content`)
  }
  say(`${String(entries.size)} sub-names with content in a child registrar`)
  return { children: Object.fromEntries([...entries.keys()].sort().map((path) => [path, entries.get(path) as ChildEntry])), shared }
}
