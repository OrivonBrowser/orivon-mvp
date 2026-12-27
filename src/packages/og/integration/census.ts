import type { Hex } from 'viem'
import { ZERO_ADDRESS, sameAddress, hashOf } from './hex.js'
import { CENSUS_KEYS, TOPICS } from './pins.js'
import type { Position } from './pins.js'
import { addressTopic, evaluateFreshness, holderOf, idTopic, latest, latestContentWrite, latestWrite, launchOf, writtenInLaunch } from './freshness.js'
import type { LimoLogs, LogLike, LogPlace, NameLogs, NameReads } from './freshness.js'

// The census: what a name's records and history looked like at the block the bundle was cut at (its checkpoint). Scanning a
// name's logs from 2015 costs tens of thousands of node calls, so the bundle carries the answer up to the checkpoint and
// the resolver scans only what came after. This file reads the census, turns an entry into the logs it stands for so the
// freshness rule runs over history and tail together, and cuts an entry from a name's whole history (the census tool).
// What the census says is the bundle's word, as the pinned implementation is: DESIGN.md says why that is trusted.

export const CENSUS_FORMAT = 3

/** One text key of a name at the checkpoint. */
export interface KeyEntry {
  /** keccak-256 of the value stored then. */
  readonly valueHash: string
  /** The latest log that wrote the key, with the hash of the value it carries. */
  readonly log: (Position & { readonly valueHash: string }) | null
  /** Whether the freshness rule kept the key at the checkpoint. */
  readonly counts: boolean
  readonly reason: string
}

/** The registry's own `content` slot of a name at the checkpoint. */
export interface RegistryEntry {
  /** What the slot held, 0x and 64 hexadecimal digits. */
  readonly value: string
  /** The latest log of a direct `setContent` of that value and the account that sent it, or null when there is none. */
  readonly set: (Position & { readonly by: string }) | null
  readonly counts: boolean
  readonly reason: string
}

/** A name that had a content value, in a text key or in the registry's slot, at the checkpoint. */
export interface NameEntry {
  /** Who held it then. */
  readonly holder: string
  /** Whether the holder held a wrapper token. */
  readonly wrapped: boolean
  /** The token, for a wrapped name. */
  readonly id: string | null
  /** The latest change of holder, as the rule reads it for that state: a direct setter of the registry is none. */
  readonly holderChange: Position | null
  /** The latest change of controller. */
  readonly newController: Position | null
  /** The registry's slot, null when it was empty. */
  readonly registry: RegistryEntry | null
  readonly keys: Readonly<Record<string, KeyEntry>>
  /** For a name a launcher handed to its holder: that transfer, and the keys whose latest write was in its transaction. */
  readonly launch?: LaunchEntry
}

/** The transfer of a name's token by a launcher, as far as the freshness rule needs it besides its place (`holderChange`). */
export interface LaunchEntry {
  /** The launcher's address. */
  readonly from: string
  readonly transactionHash: string
  readonly keys: readonly string[]
}

/** A name of the OG.LIMO wrapper (`me.jblay`) with a record there at the checkpoint. */
export interface WrappedEntry {
  /** Who held it then. */
  readonly holder: string
  /** The latest `OwnershipGeneration` of the node. */
  readonly generation: Position | null
  /** The latest `LegacyContentChanged`, with the value it carries. */
  readonly legacyContent: (Position & { readonly value: string }) | null
  /** Each OG Resolver text key that had a value: the hash of the value then, and the latest log that wrote the key with the hash it carries. */
  readonly texts: Readonly<Record<string, { readonly valueHash: string, readonly log: (Position & { readonly valueHash: string }) | null }>>
}

/** A sub-name of a name in the 2022 wrapper (`shop.ubee`) with content in its registrar at the checkpoint. */
export interface ChildEntry {
  readonly registrar: string
  /** Who held the parent then. */
  readonly holder: string
  /** The latest transfer of the parent's token to that holder. */
  readonly transfer: Position | null
  /** The latest `RecordChanged` of the label, with the content it carries. */
  readonly record: (Position & { readonly value: string }) | null
}

export interface Census {
  readonly format: number
  readonly block: number
  readonly blockHash: string
  readonly implementation: string
  readonly upgrades: readonly (Position & { readonly implementation: string })[]
  readonly names: Readonly<Record<string, NameEntry>>
  /** By name without `.og`. */
  readonly wrapped: Readonly<Record<string, WrappedEntry>>
  /** By name without `.og`. */
  readonly children: Readonly<Record<string, ChildEntry>>
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The census a bundle carries, checked for shape: a malformed one is a broken bundle, and it fails every lookup that needs it
 * rather than guessing.
 * @param raw the parsed census.json
 */
export function readCensus (raw: unknown): Census {
  if (!isObject(raw) || raw['format'] !== CENSUS_FORMAT) throw new Error('the census is not in a format this resolver reads')
  const { block, blockHash, implementation, upgrades, names, wrapped, children } = raw
  if (!Number.isSafeInteger(block) || typeof blockHash !== 'string' || typeof implementation !== 'string' || !Array.isArray(upgrades) || !isObject(names) || !isObject(wrapped) || !isObject(children)) throw new Error('the census lacks a block, an implementation or names')
  return raw as unknown as Census
}

/** The name's entry, or null for a name that had no content value, in a text key or the registry's slot, at the checkpoint. */
export const entryOf = (census: Census, label: string): NameEntry | null => Object.hasOwn(census.names, label) ? census.names[label] ?? null : null

const own = <T>(record: Readonly<Record<string, T>>, path: string): T | null => Object.hasOwn(record, path) ? record[path] ?? null : null

/** The entry of a name in the OG.LIMO wrapper, or null for one with no record there at the checkpoint. */
export const wrappedEntryOf = (census: Census, path: string): WrappedEntry | null => own(census.wrapped, path)

/** The entry of a sub-name's content, or null for one with none at the checkpoint. */
export const childEntryOf = (census: Census, path: string): ChildEntry | null => own(census.children, path)

const ZERO_TOPIC: Hex = `0x${'0'.repeat(64)}`

const placeAt = (at: Position | null | undefined, checkpoint: number): { blockNumber: number, logIndex: number } =>
  at === undefined || at === null ? { blockNumber: checkpoint, logIndex: -1 } : { blockNumber: at.block, logIndex: at.logIndex }

/** The wrapper entry's logs, and the change of holder it stands for while the holder is still the one it names. */
function withLimo (tail: LimoLogs | undefined, entry: WrappedEntry | null, holder: string, checkpoint: number): LimoLogs {
  const generations = [...(tail?.generations ?? [])]
  const legacyContent = [...(tail?.legacyContent ?? [])]
  const texts = [...(tail?.texts ?? [])]
  // No entry means no record at the checkpoint: whatever the name holds was written after it, so the holder's change stands at it.
  if (entry === null || sameAddress(entry.holder, holder)) generations.push(placeAt(entry?.generation, checkpoint))
  const legacy = entry?.legacyContent
  if (legacy !== undefined && legacy !== null) legacyContent.push({ ...placeAt(legacy, checkpoint), value: legacy.value })
  for (const [name, one] of Object.entries(entry?.texts ?? {})) {
    if (one.log !== null) texts.push({ ...placeAt(one.log, checkpoint), key: name, valueHash: one.log.valueHash })
  }
  return { generations, legacyContent, texts }
}

/**
 * The logs the freshness rule reads for a name now: the tail the node returned for (checkpoint, block], and what the census says
 * of everything before, as the logs it stands for. A census entry gives the holder at the checkpoint, so it stands for the change
 * of holder only while the holder is still that one; any other holder must show a change of its own in the tail. A name with no
 * entry had no record at the checkpoint, so any record it has was written after it, and a change of holder or controller
 * before the checkpoint is before that record: a change before the checkpoint stands for the holder having been the holder then. The latest
 * `setContent` the census saw stands as that call, wherever the holder is now: a holder who changed since shows a change of his own in the
 * tail, which comes after it.
 */
export function mergedLogs ({ key, reads, entry, wrapped: limoEntry = null, child = null, checkpoint, tail }: { key: Hex, reads: NameReads, entry: NameEntry | null, wrapped?: WrappedEntry | null, child?: ChildEntry | null, checkpoint: number, tail: NameLogs }): NameLogs {
  const logs = { ...tail, setText: [...tail.setText], newController: [...tail.newController], registryChanged: [...tail.registryChanged], wrapperTransfers: [...tail.wrapperTransfers] }
  const { holder, wrapped, limo, child: isChild } = holderOf(key, reads)
  if (holder === null) return logs
  const id = String(reads.nameToId)
  const transfer = (at: Position | null | undefined, launch?: LaunchEntry): void => {
    const from = launch === undefined ? { topic: ZERO_TOPIC } : { topic: addressTopic(launch.from), transactionHash: launch.transactionHash }
    logs.wrapperTransfers.push({ ...placeAt(at, checkpoint), topics: [TOPICS.transfer, from.topic, addressTopic(holder), idTopic(id)], ...(from.transactionHash === undefined ? {} : { transactionHash: from.transactionHash }) })
  }
  if (isChild) {
    if (child === null || sameAddress(child.holder, holder)) transfer(child?.transfer)
    // A record of another registrar than the one the name has now says nothing of this one.
    const record = child !== null && reads.child !== undefined && sameAddress(child.registrar, reads.child.registrar) ? child.record : null
    if (record !== null) logs.childRecords = [...(tail.childRecords ?? []), { ...placeAt(record, checkpoint), value: record.value }]
    return logs
  }
  if (limo) logs.limo = withLimo(tail.limo, limoEntry, holder, checkpoint)
  else {
    const sameHolder = entry === null || (sameAddress(entry.holder, holder) && entry.wrapped === wrapped && (!wrapped || entry.id === id))
    if (sameHolder) {
      if (wrapped) transfer(entry?.holderChange, entry?.launch)
      else logs.registryChanged.push({ ...placeAt(entry?.holderChange, checkpoint), topics: [TOPICS.changed, key] })
    }
  }
  if (entry === null) return logs
  const set = entry.registry?.set
  if (entry.registry !== null && set !== undefined && set !== null) {
    logs.registryChanged.push({ blockNumber: set.block, logIndex: set.logIndex, topics: [TOPICS.changed, key], call: { fn: 'setContent', value: entry.registry.value, by: set.by } })
  }
  if (entry.newController !== null) logs.newController.push({ blockNumber: entry.newController.block, logIndex: entry.newController.logIndex, topics: [TOPICS.newController, key, ZERO_TOPIC] })
  for (const [name, one] of Object.entries(entry.keys)) {
    if (one.log === null) continue
    const transactionHash = entry.launch?.keys.includes(name) === true ? entry.launch.transactionHash : undefined
    logs.setText.push({ blockNumber: one.log.block, logIndex: one.log.logIndex, topics: [TOPICS.setTextRecord, key, hashOf(name), one.log.valueHash], ...(transactionHash === undefined ? {} : { transactionHash }) })
  }
  return logs
}

/**
 * A name's entry at a block, from its state then and every log it ever had: the census tool's cut of one name.
 * @param reads the state at the block, `values` holding every key of `CENSUS_KEYS`
 * @param logs every log of the name up to the block, the registry's with the call each made (`call`)
 * @returns null for a name that is not there or had no content value, in a text key or in the registry's slot
 */
export function censusEntryOf (key: Hex, reads: NameReads, logs: NameLogs): NameEntry | null {
  const verdict = evaluateFreshness(key, reads, logs)
  if (!verdict.found || verdict.holder === null) return null
  const keys: Record<string, KeyEntry> = {}
  for (const name of CENSUS_KEYS) {
    const value = reads.values[name]
    const one = verdict.keys[name]
    if (value === null || value === undefined || value === '' || one === undefined) continue
    const written = latestWrite(logs, name)
    keys[name] = {
      valueHash: hashOf(value),
      log: written === null ? null : { block: written.blockNumber, logIndex: written.logIndex, valueHash: written.topics[3] ?? '' },
      counts: one.counts,
      reason: one.reason
    }
  }
  const slot = verdict.registry
  const written = slot.value === undefined ? null : latestContentWrite(logs, slot.value)
  const set = written?.call?.fn === 'setContent' ? { block: written.blockNumber, logIndex: written.logIndex, by: written.call.by } : null
  const registry = slot.reason === 'empty' || slot.value === undefined
    ? null
    : { value: slot.value, set, counts: slot.counts, reason: slot.reason }
  if (Object.keys(keys).length === 0 && registry === null) return null
  const launch = launchEntryOf(verdict.wrapped ? launchOf(logs, verdict.holder) : null, logs, Object.keys(keys))
  return {
    holder: verdict.holder,
    wrapped: verdict.wrapped,
    id: verdict.wrapped ? String(reads.nameToId) : null,
    holderChange: verdict.holderChange ?? null,
    newController: verdict.controllerChange ?? null,
    registry,
    keys,
    ...(launch === null ? {} : { launch })
  }
}

/** What the census keeps of a launch: null when there is none, or no key's latest write was in it. */
function launchEntryOf (launch: LogLike | null, logs: NameLogs, keys: readonly string[]): LaunchEntry | null {
  const written = keys.filter((name) => {
    const write = latestWrite(logs, name)
    return write !== null && writtenInLaunch(name, write, launch)
  })
  if (launch === null || written.length === 0) return null
  return { from: `0x${(launch.topics[1] ?? '').slice(-40).toLowerCase()}`, transactionHash: launch.transactionHash ?? '', keys: written }
}

const position = (log: LogPlace): Position => ({ block: log.blockNumber, logIndex: log.logIndex })

/**
 * The entry of a name of the OG.LIMO wrapper at a block, from its state then and every log of its node.
 * @returns null for a name that is not there, or had no OG Resolver text and no write of the slot through the wrapper
 */
export function censusWrappedEntryOf (reads: NameReads, logs: NameLogs): WrappedEntry | null {
  const holder = reads.limo?.owner ?? null
  if (reads.limo === undefined || holder === null || sameAddress(holder, ZERO_ADDRESS)) return null
  const texts: WrappedEntry['texts'] = Object.fromEntries(Object.entries(reads.limo.texts).flatMap(([name, value]) => {
    if (value === null || value === '') return []
    const written = latest((logs.limo?.texts ?? []).filter((log) => log.key === name))
    return [[name, { valueHash: hashOf(value), log: written === null ? null : { ...position(written), valueHash: written.valueHash } }]]
  }))
  const legacy = latest(logs.limo?.legacyContent ?? [])
  if (Object.keys(texts).length === 0 && legacy === null) return null
  const generation = latest(logs.limo?.generations ?? [])
  return {
    holder,
    generation: generation === null ? null : position(generation),
    legacyContent: legacy === null ? null : { ...position(legacy), value: legacy.value },
    texts
  }
}

/**
 * The entry of a sub-name of a name in the 2022 wrapper at a block.
 * @returns null when the registrar is not one this build reads, or holds nothing for the label and never logged it
 */
export function censusChildEntryOf (key: Hex, reads: NameReads, logs: NameLogs): ChildEntry | null {
  const verdict = evaluateFreshness(key, reads, logs)
  const child = reads.child
  if (!verdict.child || verdict.holder === null || child === undefined || !child.codeOk) return null
  const record = latest(logs.childRecords ?? [])
  if (record === null) return null
  return {
    registrar: child.registrar,
    holder: verdict.holder,
    transfer: verdict.holderChange ?? null,
    record: { ...position(record), value: record.value }
  }
}
