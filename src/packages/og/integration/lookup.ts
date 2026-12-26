import type { Address, Hex } from 'viem'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { recordsOf } from './answer.js'
import type { Chain, Log } from './chain.js'
import { childEntryOf, entryOf, mergedLogs, wrappedEntryOf } from './census.js'
import type { Census } from './census.js'
import { evaluateFreshness, holderOf, idTopic, nameLogsOf } from './freshness.js'
import type { LimoLogs, NameLogs, NameReads, Verdict } from './freshness.js'
import { guardResolver } from './guard.js'
import { sameAddress } from './hex.js'
import { newCall } from './launcher.js'
import type { Call } from './launcher.js'
import { keyOf, nodeOf } from './name.js'
import { childRecordsOf, limoLogsOf } from './og-logs.js'
import { CENSUS_KEYS, CHILD_CONTENT, FORWARD_KEY, LIMO_RESOLVER, LIMO_WRAPPER, OG_FORWARD, PROXY, REGISTRY, REGISTRY_CONTENT, TOPICS, WRAPPER } from './pins.js'
import { decodeRegistryCall, SETTERS } from './registry-calls.js'
import type { RegistryCall } from './registry-calls.js'
import { pinBlocks, readName } from './state.js'
import { OgRefusal, readTransactions, scanLogs } from './tail.js'
import type { ScanOptions, Session } from './tail.js'

// Resolves a name under `.og` from the contracts on chain: `alice.og` is the registry key `alice`, held by whoever the registry (or a
// wrapper) says, with the records each way of writing them gives it: the 2022 resolver's texts, the registry's own `content` slot, the
// OG Resolver's texts for a name in the OG.LIMO wrapper and a child registrar's content for a sub-name of a name in the 2022 wrapper. A
// record counts only when the present holder could have written it (freshness.ts), and the 2022 resolver's only while its contract is the
// one this bundle was built against (guard.ts). Every read is made at one block. History up to the census checkpoint is the bundle's
// (census.ts); the rest, from the checkpoint to that block, is read from the node by name, window by window (tail.ts), within the time the
// call has, and the transaction behind each registry log (what the call was) after it. Only the history a rule needs is read.

/** What one call brings. */
export interface Lookup {
  /** What the resolver remembers between calls. */
  readonly session: Session
  /** The bundle's census. */
  readonly census: Census
  /** Fires when the call is no longer wanted. */
  readonly signal?: AbortSignal | undefined
  /** Milliseconds since the epoch by which the call must have answered. */
  readonly deadlineAt?: number | undefined
}

const NAME_EVENTS = new Set<string>([TOPICS.changed, TOPICS.setTextRecord, TOPICS.newController])
const LIMO_EVENTS = new Set<string>([TOPICS.ownershipGeneration, TOPICS.legacyContentChanged, TOPICS.textChanged])

/** What a scan of one name's logs shares. */
interface Range { readonly name: string, readonly block: number, readonly final: number, readonly call: Call }

const scanOptions = (lookup: Lookup, { name, final, call }: Range): ScanOptions & { call: Call, final: number } =>
  ({ deadlineAt: lookup.deadlineAt, signal: lookup.signal, what: `the recent history of ${name}`, call, final })

/** The 2022 wrapper's transfers of a name's token since the census. */
async function scanTransfers (chain: Chain, lookup: Lookup, range: Range, tokenId: string): Promise<Log[]> {
  const tokenTopic = idTopic(tokenId)
  return await scanLogs(chain, lookup.session, {
    id: `token:${tokenId}`,
    address: WRAPPER,
    topics: [TOPICS.transfer, null, null, tokenTopic],
    from: lookup.census.block + 1,
    to: range.block,
    accept: (log) => sameAddress(log.address, WRAPPER) && log.topics[0]?.toLowerCase() === TOPICS.transfer && log.topics[3]?.toLowerCase() === tokenTopic
  }, scanOptions(lookup, range))
}

/**
 * Every log of the name between the census checkpoint and `block`, by event: the registry's and the resolver's logs that carry the
 * name (one query), and for a wrapped name the wrapper's transfers of its token (a second).
 */
async function scanName (chain: Chain, lookup: Lookup, range: Range, key: Hex, tokenId: string | null): Promise<NameLogs> {
  const named = scanLogs(chain, lookup.session, {
    id: `name:${key}`,
    address: [REGISTRY, PROXY],
    topics: [null, key],
    from: lookup.census.block + 1,
    to: range.block,
    accept: (log) => log.topics[1]?.toLowerCase() === key && NAME_EVENTS.has(log.topics[0]?.toLowerCase() ?? '') && (sameAddress(log.address, REGISTRY) || sameAddress(log.address, PROXY))
  }, scanOptions(lookup, range))
  const [found, moved] = await Promise.all([named, tokenId === null ? Promise.resolve([]) : scanTransfers(chain, lookup, range, tokenId)])
  return nameLogsOf(found, moved)
}

/** The OG.LIMO wrapper's and the OG Resolver's logs of a node since the census. */
async function scanLimo (chain: Chain, lookup: Lookup, range: Range, node: Hex): Promise<LimoLogs> {
  return limoLogsOf(await scanLogs(chain, lookup.session, {
    id: `limo:${node}`,
    address: [LIMO_WRAPPER, LIMO_RESOLVER],
    topics: [null, node],
    from: lookup.census.block + 1,
    to: range.block,
    accept: (log) => log.topics[1]?.toLowerCase() === node && LIMO_EVENTS.has(log.topics[0]?.toLowerCase() ?? '') && (sameAddress(log.address, LIMO_WRAPPER) || sameAddress(log.address, LIMO_RESOLVER))
  }, scanOptions(lookup, range)))
}

/** A child registrar's records of one label since the census, and the parent's token transfers. */
async function scanChild (chain: Chain, lookup: Lookup, range: Range, { registrar, label, tokenId }: { registrar: Address, label: string, tokenId: string }): Promise<NameLogs> {
  const labelKey = keyOf(label)
  const [records, moved] = await Promise.all([
    scanLogs(chain, lookup.session, {
      id: `child:${registrar.toLowerCase()}:${labelKey}`,
      address: registrar,
      topics: [TOPICS.recordChanged, labelKey],
      from: lookup.census.block + 1,
      to: range.block,
      accept: (log) => sameAddress(log.address, registrar) && log.topics[0]?.toLowerCase() === TOPICS.recordChanged && log.topics[1]?.toLowerCase() === labelKey
    }, scanOptions(lookup, range)),
    scanTransfers(chain, lookup, range, tokenId)
  ])
  return { ...nameLogsOf([], moved), childRecords: childRecordsOf(records) }
}

/** How many transactions are asked at once: a name's changes number a few, and the newest decide. */
const CALL_ROUND = 4

const ZERO_SLOT = `0x${'0'.repeat(64)}`

/** What the registry's transactions are read for. */
interface Wanted {
  /** The value of the slot whose last direct write is looked for, or null when the slot is not in play. */
  readonly value: string | null
  /** The account that holds the name now. */
  readonly holder: string
  /** A change of holder is needed whatever the slot says: a text record of an unwrapped name is in play. */
  readonly forTexts: boolean
  /** The name is held through a wrapper, whose own transfers or generations say when the holder changed: no registry call does. */
  readonly wrapped: boolean
}

/**
 * What each of the name's registry `Changed` logs after the checkpoint did, read from the transactions behind them, newest first and a
 * round at a time, until both what is wanted is known: the latest change of holder (which no log older than it can change) and the latest
 * direct write of the slot's value. The logs come back with `call` filled in. A call that cannot be read is no setter: a transaction the node
 * does not have, or one that could not be read in time, refuses the lookup.
 */
async function readCalls (chain: Chain, lookup: Lookup, range: Range, key: Hex, tail: NameLogs, wanted: Wanted): Promise<NameLogs> {
  const { session, signal, deadlineAt } = lookup
  const { name, block: head, final, call } = range
  const newest = [...tail.registryChanged].sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
  const calls = new Map<unknown, RegistryCall | null>()
  let moved = false
  let written: string | null = null
  for (let at = 0; at < newest.length; at += CALL_ROUND) {
    const round = newest.slice(at, at + CALL_ROUND)
    const transactions = await readTransactions(chain, session, round.map((log) => ({ hash: log.transactionHash ?? '', blockNumber: log.blockNumber })), { deadlineAt, signal, what: `what the registry did to ${name}`, call, final, head })
    round.forEach((log, index) => {
      const tx = transactions[index]
      // A transaction from another block than its log's is not the one that logged it.
      const read = tx !== undefined && tx.blockNumber === log.blockNumber ? decodeRegistryCall(tx, key) : null
      calls.set(log, read)
      if (read === null || !SETTERS.has(read.fn)) moved = true
      if (written === null && read?.fn === 'setContent' && read.value === wanted.value?.toLowerCase()) written = read.by
    })
    const haveWrite = wanted.value === null || written !== null
    const needMoved = !wanted.wrapped && (wanted.forTexts || (wanted.value !== null && !(written !== null && sameAddress(written, wanted.holder))))
    if (haveWrite && (!needMoved || moved)) break
  }
  return { ...tail, registryChanged: tail.registryChanged.map((log) => calls.has(log) ? { ...log, call: calls.get(log) ?? null } : log) }
}

/** A name as the resolver sees it, with the reasons behind every record. */
export interface Inspection {
  readonly label: string
  /** The registry key. */
  readonly key: Hex
  /** The block every read was made at. */
  readonly block: number
  /** What the contracts said at `block`. */
  readonly reads: NameReads
  readonly holder: ReturnType<typeof holderOf>
  /** Which keys count and why, and whether the registry's slot does; null for a name that is not there, or when `refusal` is set. */
  readonly verdict: Verdict | null
  /** Why the records could not be vouched for: the resolver contract changed, or the history or a transaction in it could not be read in time. */
  readonly refusal: OgRefusal | null
}

/**
 * Everything `resolveOg` knows about a name, before it makes an answer of it. The history is read only when a record needs it.
 * @param path a name without `.og`, as `ogNameFromHost` gives it
 * @param keys the 2022 resolver's text keys to read, every one an answer is made of by default
 */
export async function inspectOg (chain: Chain, path: string, lookup: Lookup, keys: readonly string[] = CENSUS_KEYS): Promise<Inspection> {
  const { census, signal } = lookup
  const labels = path.split('.')
  const root = labels.at(-1) ?? ''
  const subs = labels.slice(0, -1)
  const key = keyOf(root)
  const pinned = await pinBlocks(chain)
  const block = Math.max(pinned.block, census.block)
  signal?.throwIfAborted()
  const reads = await readName(chain, key, block, keys, subs)
  const holder = holderOf(key, reads)
  const base = { label: path, key, block, reads, holder }
  if (!holder.found || holder.holder === null) return { ...base, verdict: null, refusal: null }
  const range: Range = { name: `${path}.og`, block, final: pinned.final, call: newCall() }
  try {
    return { ...base, verdict: await judge(chain, lookup, range, { path, root, subs, key, reads, holder }), refusal: null }
  } catch (error) {
    if (error instanceof OgRefusal) return { ...base, verdict: null, refusal: error }
    throw error
  }
}

interface Subject {
  readonly path: string
  readonly root: string
  readonly subs: readonly string[]
  readonly key: Hex
  readonly reads: NameReads
  readonly holder: ReturnType<typeof holderOf>
}

/** The verdict of a name that is there, reading what of its history its records need. */
async function judge (chain: Chain, lookup: Lookup, range: Range, { path, root, subs, key, reads, holder }: Subject): Promise<Verdict> {
  const { session, census, signal, deadlineAt } = lookup
  const empty: NameLogs = { setText: [], newController: [], registryChanged: [], wrapperTransfers: [] }
  const early = evaluateFreshness(key, reads, empty)
  const account = holder.holder ?? ''
  const nameEntry = subs.length === 0 ? entryOf(census, root) : null
  const slotValue = subs.length === 0 && !holder.stranded && reads.registryContent !== null && reads.registryContent !== ZERO_SLOT ? reads.registryContent : null

  if (holder.child) {
    const child = reads.child
    const label = subs[0]
    // Every refusal but one that says a write was not found is settled by the state alone.
    if (child === undefined || label === undefined || early.childContent?.reason !== 'no-RecordChanged-log') return early
    const tail = await scanChild(chain, lookup, range, { registrar: child.registrar as Address, label, tokenId: String(reads.nameToId) })
    return evaluateFreshness(key, reads, mergedLogs({ key, reads, entry: null, child: childEntryOf(census, path), checkpoint: census.block, tail }))
  }

  if (holder.limo) {
    const state = reads.limo
    const textHistory = state !== undefined && state.generation !== state.recordVersion && Object.values(state.texts).some((value) => (value ?? '') !== '')
    if (!textHistory && slotValue === null) return early
    const node = nodeOf(path)
    const entry = wrappedEntryOf(census, path)
    const merge = (tail: NameLogs): NameLogs => mergedLogs({ key, reads, entry: nameEntry, wrapped: entry, checkpoint: census.block, tail })
    const limo = await scanLimo(chain, lookup, range, node)
    const verdict = evaluateFreshness(key, reads, merge({ ...empty, limo }))
    if (slotValue === null || verdict.registry.counts) return verdict
    // The wrapper's write does not stand for the slot: only a direct setContent of it does.
    const named = await scanName(chain, lookup, range, key, null)
    const read = await readCalls(chain, lookup, range, key, named, { value: slotValue, holder: account, forTexts: false, wrapped: true })
    return evaluateFreshness(key, reads, merge({ ...read, limo }))
  }

  // With nothing to vouch for there is nothing to read: no text record (or a controller that is not the holder, or a name the wrapper holds
  // with no token, which keep every record out whatever the logs say) and no value in the registry's slot.
  const texts = !(Object.values(reads.values).every((value) => (value ?? '') === '') || !early.controllerOk || holder.stranded)
  if (!texts && slotValue === null) return early
  // The resolver contract's upgrades matter to its text records only.
  const [tail] = await Promise.all([
    scanName(chain, lookup, range, key, holder.wrapped ? String(reads.nameToId) : null),
    texts ? guardResolver(chain, session, { block: range.block, final: range.final, call: range.call, checkpoint: census.block, implementation: census.implementation, upgrades: census.upgrades, deadlineAt, signal }) : undefined
  ])
  // A wrapped name's holder change is the wrapper's transfer, which no registry call tells; its slot's write is a registry call still.
  const read = holder.wrapped && slotValue === null
    ? tail
    : await readCalls(chain, lookup, range, key, tail, { value: slotValue, holder: account, forTexts: texts && !holder.wrapped, wrapped: holder.wrapped })
  return evaluateFreshness(key, reads, mergedLogs({ key, reads, entry: nameEntry, checkpoint: census.block, tail: read }))
}

/** What a name's records at one block came to: those that count, as pointers, and the block every read was made at. */
export interface OgRead {
  readonly records: NameRecord[]
  /** The values of the keys that counted, by text key, and the registry's slot under `REGISTRY_CONTENT`: what `records` is made of. */
  readonly counted: Readonly<Record<string, string | null | undefined>>
  readonly block: number
}

/**
 * A name's records at one block: those that count, as pointers. Empty for a name that is not there, has none, or none that count.
 * Throws an `OgRefusal` when the answer cannot be given safely or in time, and what the node threw when it cannot be asked.
 * @param path a name without `.og`, as `ogNameFromHost` gives it
 */
export async function readOg (chain: Chain, path: string, lookup: Lookup): Promise<OgRead> {
  const found = await inspectOg(chain, path, lookup)
  if (found.refusal !== null) throw found.refusal
  if (found.verdict === null) return { records: [], counted: {}, block: found.block }
  const counted = Object.fromEntries(found.verdict.records.map((name) => [name, valueOfRecord(found.reads, found.holder.limo, name)] as const))
  return { records: recordsOf(counted, found.block), counted, block: found.block }
}

/** The value behind a record that counts. */
function valueOfRecord (reads: NameReads, limo: boolean, name: string): string | null | undefined {
  if (name === REGISTRY_CONTENT) return reads.registryContent
  if (name === CHILD_CONTENT) return reads.child?.content
  if (limo) return reads.limo?.texts[name === OG_FORWARD ? FORWARD_KEY : name]
  return reads.values[name]
}

/** `readOg`'s records alone. */
export async function resolveOg (chain: Chain, path: string, lookup: Lookup): Promise<NameRecord[]> {
  return (await readOg(chain, path, lookup)).records
}
