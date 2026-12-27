import type { Hex } from 'viem'
import { ZERO_ADDRESS, hashOf, sameAddress } from './hex.js'
import { CHILD_CONTENT, FORWARD_KEY, LAUNCHERS, LAUNCH_KEY, LIMO_WRAPPER, OG_CONTENT_KEY, OG_FORWARD, REGISTRY_CONTENT, TOPICS, WRAPPER } from './pins.js'
import type { Position } from './pins.js'
import { SETTERS } from './registry-calls.js'
import type { RegistryCall } from './registry-calls.js'

// The freshness rule of a name's records, over the reads of one block and the logs of the name. A record counts only while no one but the
// present holder could have written it, and no contract here says who did, so the logs say it. A text record of the 2022 resolver counts when
// the controller is the holder (or there is none) and the latest log of that key carries the value now stored, after the latest change of
// holder and after the latest controller change; a write of `content.ipfs` before that change of holder counts too when a pinned launcher handed
// the name over in the write's own transaction. The registry's own `content` slot counts when the latest direct `setContent` of the value now
// stored came after the latest change of holder or was sent by the holder, and for a name in the OG.LIMO wrapper also when the wrapper's own
// write of that value came after the latest change of holder. A text of the OG Resolver counts when the name never changed hands, or its write
// came after the latest change. A sub-name's registrar content counts when written after the holder took the parent. Every doubt refuses.
// Pure: no network, no clock. The census tool and the resolver run this one function.

export interface LogLike {
  readonly blockNumber: number
  readonly logIndex: number
  readonly topics: readonly string[]
  readonly transactionHash?: string
  /**
   * For a registry `Changed` log whose transaction was read: the direct call it made about the name, or null for any other (a call
   * through a contract, an unknown selector, input that does not decode). A log with no `call` was not read, as the census's stand-in
   * for a change of holder is not, and an unread call is a change of holder.
   */
  readonly call?: RegistryCall | null
}

/** A log carrying a 32-byte value: the wrapper's write of the slot, or a child registrar's record. */
export interface ValueLog extends LogPlace { readonly value: string }
/** A write of one OG Resolver text key, with the hash of the value it carries. */
export interface TextLog extends LogPlace { readonly key: string, readonly valueHash: string }
/** A log's place as a log gives it. */
export interface LogPlace { readonly blockNumber: number, readonly logIndex: number }

/** The logs of a name in the OG.LIMO wrapper. */
export interface LimoLogs {
  /** Each `OwnershipGeneration` of the node: a wrap, a transfer or an unwrap. */
  readonly generations: readonly LogPlace[]
  readonly legacyContent: readonly ValueLog[]
  readonly texts: readonly TextLog[]
}

/** The logs of one name, each list of one event. */
export interface NameLogs {
  readonly setText: readonly LogLike[]
  readonly newController: readonly LogLike[]
  readonly registryChanged: readonly LogLike[]
  readonly wrapperTransfers: readonly LogLike[]
  readonly limo?: LimoLogs
  /** The `RecordChanged` logs of a sub-name's label, from the registrar the parent has now. */
  readonly childRecords?: readonly ValueLog[]
}

/** What the name's contracts say at one block. */
export interface NameReads {
  readonly registryOwner: string
  /** The wrapper's token for the name, 0 for none. */
  readonly nameToId: bigint
  /** The key the token stands for, or null when the read failed. */
  readonly idToName: string | null
  /** The token's holder, or null when there is no such token. */
  readonly ownerOf: string | null
  /** The account that may also write the name's records, the zero address for none, null when the read failed. */
  readonly controller: string | null
  /** The registry's own `content` slot: 0x and 64 hexadecimal digits, all zeros for none, null when the read failed. */
  readonly registryContent: string | null
  /** The text records, by key; null or empty for a key with no value. */
  readonly values: Readonly<Record<string, string | null>>
  /** How many labels the name has before the registry name; 0 (the default) for a registry name. */
  readonly subLabels?: number
  /** For a name whose registry owner is the OG.LIMO wrapper: the node of the name, not of its root. */
  readonly limo?: LimoReads
  /** For a sub-name of a name in the 2022 wrapper. */
  readonly child?: ChildReads
}

export interface LimoReads {
  /** `ownerOf(node)`: the zero address for no such name, null when the read failed. */
  readonly owner: string | null
  readonly generation: bigint | null
  readonly recordVersion: bigint | null
  /** The OG Resolver's texts, by key. */
  readonly texts: Readonly<Record<string, string | null>>
}

export interface ChildReads {
  /** The registrar in the registry's `register` slot, the zero address for none. */
  readonly registrar: string
  /** Whether its code is one this build reads. */
  readonly codeOk: boolean
  /** The key the registrar says it serves. */
  readonly parent: string | null
  /** The label's content, 0x and 64 hexadecimal digits. */
  readonly content: string | null
}

export type Reason = 'passes' | 'holder-is-the-wrapper-with-no-token' | 'controller-is-not-the-holder' | 'no-SetTextRecord-log' | 'latest-log-carries-another-value' | 'no-holder-change-log' | 'set-before-the-last-holder-change' | 'set-before-the-last-NewController'
/** Why the registry's slot does not count, besides `no-holder-change-log` and the reasons of a text key. */
export type RegistryReason = 'registry-content-no-holder' | 'registry-content-on-a-wrapped-name' | 'registry-content-no-setContent-log' | 'registry-content-set-before-the-last-holder-change'
  | 'latest-LegacyContentChanged-carries-another-value' | 'no-OwnershipGeneration-log' | 'legacy-content-set-before-the-last-ownership-generation'
/** Why a name in the OG.LIMO wrapper's OG Resolver text does not count, besides `empty` and `passes`. */
export type OgReason = 'held-in-the-og-limo-wrapper' | 'og-wrapper-state-unreadable' | 'no-TextChanged-log' | 'latest-TextChanged-carries-another-value' | 'no-OwnershipGeneration-log' | 'text-set-before-the-last-ownership-generation'
/** Why a sub-name's registrar content does not count, besides `empty` and `passes`. */
export type ChildReason = 'no-child-registrar' | 'child-registrar-code-not-pinned' | 'child-registrar-of-another-parent' | 'no-RecordChanged-log' | 'latest-RecordChanged-carries-another-value' | 'no-parent-transfer-log' | 'record-set-before-the-last-parent-transfer'

export interface KeyVerdict {
  readonly counts: boolean
  readonly reason: Reason | RegistryReason | OgReason | ChildReason | 'empty'
  readonly value?: string
  readonly writtenAt: Position | null
}

export interface Holder {
  readonly found: boolean
  readonly holder: string | null
  readonly wrapped: boolean
  readonly stranded: boolean
  /** The holder is a token holder of the OG.LIMO wrapper. */
  readonly limo: boolean
  /** A sub-name of a name in the 2022 wrapper, held by the parent's holder. */
  readonly child: boolean
}

export interface Verdict extends Holder {
  readonly controllerOk: boolean
  readonly keys: Record<string, KeyVerdict>
  readonly registry: KeyVerdict
  /** For a name in the OG.LIMO wrapper: its OG Resolver texts, by key. */
  readonly og: Record<string, KeyVerdict>
  /** For a sub-name of a 2022 name: its registrar content. */
  readonly childContent: KeyVerdict | null
  /** The text keys that count, then `REGISTRY_CONTENT` when the slot does, then what the OG Resolver or the registrar gives. */
  readonly records: string[]
  readonly holderChange?: Position | null
  readonly controllerChange?: Position | null
}

/** @param id a token id */
export const idTopic = (id: string | bigint): Hex => `0x${BigInt(id).toString(16).padStart(64, '0')}`

export const addressTopic = (address: string): Hex => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`

/** A log's place as one number: block numbers stay under 2^27 and log indexes under a million, so it orders exactly in a double. */
const place = (log: { blockNumber: number, logIndex: number }): number => log.blockNumber * 1e6 + log.logIndex

/** The last of the logs in chain order, or null when there is none. */
export function latest<T extends LogPlace> (logs: readonly T[]): T | null {
  return logs.reduce<T | null>((best, log) => best === null || place(log) > place(best) ? log : best, null)
}

const is = (topic: string, wanted: string): boolean => topic.toLowerCase() === wanted

/** A name's logs by event: `found` is the registry's and the resolver's logs that carry the name, `moved` the wrapper's transfers of the name's token. */
export function nameLogsOf (found: readonly LogLike[], moved: readonly LogLike[]): NameLogs {
  const of = (topic: string): LogLike[] => found.filter((log) => is(log.topics[0] ?? '', topic))
  return { setText: of(TOPICS.setTextRecord), newController: of(TOPICS.newController), registryChanged: of(TOPICS.changed), wrapperTransfers: [...moved] }
}

/** The latest log that wrote `name`'s text key, or null. Logs of an unset carry the hash of the empty key, so they never match one. */
export const latestWrite = (logs: NameLogs, name: string): LogLike | null =>
  latest(logs.setText.filter((log) => is(log.topics[0] ?? '', TOPICS.setTextRecord) && is(log.topics[2] ?? '', hashOf(name))))

const TRANSACTION_HASH = /^0x[0-9a-f]{64}$/i

/** The transfer by which a pinned launcher gave the name to `holder`, or null: the latest transfer of the token is to the holder and from a launcher. */
export function launchOf (logs: NameLogs, holder: string): LogLike | null {
  const moved = latest(logs.wrapperTransfers.filter((log) => is(log.topics[0] ?? '', TOPICS.transfer)))
  if (moved === null || !is(moved.topics[2] ?? '', addressTopic(holder))) return null
  return LAUNCHERS.some((launcher) => is(moved.topics[1] ?? '', addressTopic(launcher))) ? moved : null
}

/** Whether `written`, the latest write of the text key `name`, is the launcher's own: the one key it writes, in the launch's transaction. A log with no whole transaction hash is of none. */
export function writtenInLaunch (name: string, written: LogLike, launch: LogLike | null): boolean {
  const hash = launch?.transactionHash
  return name === LAUNCH_KEY && launch !== null && hash !== undefined && TRANSACTION_HASH.test(hash) && written.blockNumber === launch.blockNumber && written.transactionHash?.toLowerCase() === hash.toLowerCase()
}

/**
 * Who holds the name, by who the registry says owns the root key: an account holds its name and has no sub-names; the 2022 wrapper's name is
 * held by its token's holder, and so is the sub-name its child registrar serves; the OG.LIMO wrapper's names, root or sub, are held by the
 * account `ownerOf` of the node says. A name the 2022 wrapper holds with no token for it (or a token for another name) has no holder but the
 * wrapper itself, and no sub-name.
 */
export function holderOf (key: string, reads: NameReads): Holder {
  const owner = reads.registryOwner
  const subs = reads.subLabels ?? 0
  const gone = { found: false, holder: null, wrapped: false, stranded: false, limo: false, child: false }
  if (owner === '' || sameAddress(owner, ZERO_ADDRESS)) return gone
  if (sameAddress(owner, LIMO_WRAPPER)) {
    const held = reads.limo?.owner ?? null
    return held === null || sameAddress(held, ZERO_ADDRESS) ? gone : { ...gone, found: true, holder: held, limo: true }
  }
  if (!sameAddress(owner, WRAPPER)) return subs > 0 ? gone : { ...gone, found: true, holder: owner }
  const issued = reads.nameToId !== 0n && reads.idToName !== null && reads.idToName.toLowerCase() === key && reads.ownerOf !== null
  if (subs > 0) return subs === 1 && issued ? { ...gone, found: true, holder: reads.ownerOf, wrapped: true, child: true } : gone
  return issued ? { ...gone, found: true, holder: reads.ownerOf, wrapped: true } : { ...gone, found: true, holder: owner, stranded: true }
}

/** Whether a registry `Changed` log is the name changing hands: any but a direct call of a setter the owner made, so a call that was not read is one. */
const changesHolder = (log: LogLike): boolean => is(log.topics[0] ?? '', TOPICS.changed) && !(log.call !== undefined && log.call !== null && SETTERS.has(log.call.fn))

const ZERO_SLOT = `0x${'0'.repeat(64)}`

const at = (log: LogPlace | null): Position | null => log === null ? null : { block: log.blockNumber, logIndex: log.logIndex }

/** The latest direct `setContent` of `value`, or null. */
export const latestContentWrite = (logs: NameLogs, value: string): LogLike | null =>
  latest(logs.registryChanged.filter((log) => is(log.topics[0] ?? '', TOPICS.changed) && log.call?.fn === 'setContent' && log.call.value.toLowerCase() === value.toLowerCase()))

/** Why the wrapper's own write of the slot does not stand for it, or null when there is none, and `passes` when it does. */
function legacyVerdict (value: string, logs: NameLogs): { reason: RegistryReason | 'passes', log: ValueLog } | null {
  const written = latest(logs.limo?.legacyContent ?? [])
  if (written === null) return null
  const taken = latest(logs.limo?.generations ?? [])
  if (written.value.toLowerCase() !== value) return { reason: 'latest-LegacyContentChanged-carries-another-value', log: written }
  if (taken === null) return { reason: 'no-OwnershipGeneration-log', log: written }
  return { reason: place(written) > place(taken) ? 'passes' : 'legacy-content-set-before-the-last-ownership-generation', log: written }
}

/**
 * Whether the registry's `content` slot counts. Only the owner writes it, but a transfer leaves the value to the next owner and nothing in
 * the slot says who wrote it, so it counts only when the latest direct `setContent` of the value now stored came after the latest change of
 * holder or was sent by the account that holds the name now (wrapping one's own name is not a sale), or, for a name of the OG.LIMO wrapper,
 * when the wrapper's write of that value came after the latest change of holder. A write made through any other contract has no such log.
 * @param holderChange the latest change of holder: the wrapper's transfer, the OG.LIMO wrapper's generation or the registry's own change
 */
function registryVerdict (reads: NameReads, held: Holder, logs: NameLogs, holderChange: LogPlace | null): KeyVerdict {
  const value = reads.registryContent?.toLowerCase() ?? null
  if (value === null || value === ZERO_SLOT || (reads.subLabels ?? 0) > 0) return { counts: false, reason: 'empty', writtenAt: null }
  if (held.holder === null) return { counts: false, reason: 'registry-content-no-holder', value, writtenAt: null }
  if (held.stranded) return { counts: false, reason: 'registry-content-on-a-wrapped-name', value, writtenAt: null }
  const written = latestContentWrite(logs, value)
  const by = written?.call?.fn === 'setContent' ? written.call.by : null
  let reason: KeyVerdict['reason'] = 'passes'
  let writtenAt = at(written)
  if (written === null) reason = 'registry-content-no-setContent-log'
  else if (by === null || !sameAddress(by, held.holder)) {
    if (holderChange === null) reason = 'no-holder-change-log'
    else if (place(written) <= place(holderChange)) reason = 'registry-content-set-before-the-last-holder-change'
  }
  if (held.limo && reason !== 'passes') {
    const through = legacyVerdict(value, logs)
    if (through !== null && (through.reason === 'passes' || written === null)) {
      reason = through.reason
      writtenAt = at(through.log)
    }
  }
  return { counts: reason === 'passes', reason, value, writtenAt }
}

/** An OG Resolver text: its holder's by proven state when the name never changed hands, otherwise only by the log of its write. */
function ogVerdict (name: string, value: string | null, limo: LimoReads, logs: NameLogs): KeyVerdict {
  if (value === null || value === '') return { counts: false, reason: 'empty', writtenAt: null }
  const { generation, recordVersion } = limo
  if (generation === null || recordVersion === null || recordVersion === 0n) return { counts: false, reason: 'og-wrapper-state-unreadable', value, writtenAt: null }
  if (generation === recordVersion) return { counts: true, reason: 'passes', value, writtenAt: null }
  const written = latest((logs.limo?.texts ?? []).filter((log) => log.key === name))
  const taken = latest(logs.limo?.generations ?? [])
  let reason: OgReason | 'passes' = 'passes'
  if (written === null) reason = 'no-TextChanged-log'
  else if (!is(written.valueHash, hashOf(value))) reason = 'latest-TextChanged-carries-another-value'
  else if (taken === null) reason = 'no-OwnershipGeneration-log'
  else if (place(written) <= place(taken)) reason = 'text-set-before-the-last-ownership-generation'
  return { counts: reason === 'passes', reason, value, writtenAt: at(written) }
}

/** A sub-name's registrar content. */
function childVerdict (key: string, child: ChildReads | undefined, logs: NameLogs, holderChange: LogPlace | null): KeyVerdict {
  const refused = (reason: KeyVerdict['reason'], value?: string, written: Position | null = null): KeyVerdict => ({ counts: false, reason, ...(value === undefined ? {} : { value }), writtenAt: written })
  if (child === undefined || sameAddress(child.registrar, ZERO_ADDRESS)) return refused('no-child-registrar')
  if (!child.codeOk) return refused('child-registrar-code-not-pinned')
  if (child.parent === null || child.parent.toLowerCase() !== key.toLowerCase()) return refused('child-registrar-of-another-parent')
  const value = child.content?.toLowerCase() ?? null
  if (value === null || value === ZERO_SLOT) return refused('empty')
  const written = latest(logs.childRecords ?? [])
  if (written === null) return refused('no-RecordChanged-log', value)
  if (written.value.toLowerCase() !== value) return refused('latest-RecordChanged-carries-another-value', value, at(written))
  if (holderChange === null) return refused('no-parent-transfer-log', value, at(written))
  if (place(written) <= place(holderChange)) return refused('record-set-before-the-last-parent-transfer', value, at(written))
  return { counts: true, reason: 'passes', value, writtenAt: at(written) }
}

/** Which of the name's records count, and why each does or does not. */
export function evaluateFreshness (key: string, reads: NameReads, logs: NameLogs): Verdict {
  const held = holderOf(key, reads)
  const { found, holder, wrapped, stranded, limo, child } = held
  const keys: Record<string, KeyVerdict> = {}
  const og: Record<string, KeyVerdict> = {}
  const records: string[] = []
  const transfers = (to: string): LogLike[] => logs.wrapperTransfers.filter((log) => is(log.topics[0] ?? '', TOPICS.transfer) && is(log.topics[2] ?? '', addressTopic(to)))
  const rest = { found, wrapped, stranded, limo, child, holder, keys, og, records }
  if (holder === null) return { ...rest, controllerOk: false, registry: registryVerdict(reads, held, logs, null), childContent: null }
  if (child) {
    const change = latest(transfers(holder))
    const childContent = childVerdict(key, reads.child, logs, change)
    if (childContent.counts) records.push(CHILD_CONTENT)
    return { ...rest, controllerOk: false, registry: registryVerdict(reads, held, logs, null), childContent, holderChange: at(change), controllerChange: null }
  }
  if (limo) {
    for (const [name, value] of Object.entries(reads.values)) {
      if (value === null || value === '') continue
      const written = latestWrite(logs, name)
      keys[name] = { counts: false, reason: 'held-in-the-og-limo-wrapper', value, writtenAt: at(written) }
    }
    const state = reads.limo as LimoReads
    const change = latest(logs.limo?.generations ?? [])
    const registry = registryVerdict(reads, held, logs, change)
    if (registry.counts) records.push(REGISTRY_CONTENT)
    for (const [name, record] of [[OG_CONTENT_KEY, OG_CONTENT_KEY], [FORWARD_KEY, OG_FORWARD]] as const) {
      og[name] = ogVerdict(name, state.texts[name] ?? null, state, logs)
      if (og[name].counts) records.push(record)
    }
    return { ...rest, controllerOk: false, registry, childContent: null, holderChange: at(change), controllerChange: at(latest(logs.newController)) }
  }
  // A name the wrapper holds with no token has the wrapper for its holder, which never writes a text record: no key of it counts, whoever the controller is.
  const controllerOk = reads.controller !== null && (sameAddress(reads.controller, ZERO_ADDRESS) || sameAddress(reads.controller, holder))
  const changes = wrapped ? transfers(holder) : logs.registryChanged.filter(changesHolder)
  const holderChange = latest(changes)
  const launch = wrapped ? launchOf(logs, holder) : null
  const controllerChange = latest(logs.newController.filter((log) => is(log.topics[0] ?? '', TOPICS.newController)))
  for (const [name, value] of Object.entries(reads.values)) {
    if (value === null || value === '') {
      keys[name] = { counts: false, reason: 'empty', writtenAt: null }
      continue
    }
    const written = latestWrite(logs, name)
    let reason: Reason = 'passes'
    if (stranded) reason = 'holder-is-the-wrapper-with-no-token'
    else if (!controllerOk) reason = 'controller-is-not-the-holder'
    else if (written === null) reason = 'no-SetTextRecord-log'
    else if (!is(written.topics[3] ?? '', hashOf(value))) reason = 'latest-log-carries-another-value'
    else if (holderChange === null) reason = 'no-holder-change-log'
    else if (place(written) <= place(holderChange) && !writtenInLaunch(name, written, launch)) reason = 'set-before-the-last-holder-change'
    else if (controllerChange !== null && place(written) <= place(controllerChange)) reason = 'set-before-the-last-NewController'
    keys[name] = { counts: reason === 'passes', reason, value, writtenAt: written === null ? null : { block: written.blockNumber, logIndex: written.logIndex } }
    if (reason === 'passes') records.push(name)
  }
  const registry = registryVerdict(reads, held, logs, holderChange)
  if (registry.counts) records.push(REGISTRY_CONTENT)
  return { ...rest, controllerOk, registry, childContent: null, holderChange: at(holderChange), controllerChange: at(controllerChange) }
}
