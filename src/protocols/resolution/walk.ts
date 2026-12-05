// The plan for loading a name's records in the person's order: which source tries which record, where the walk
// stops to ask, and how a load's time is shared. Pure, so the registry, the verifier host and the surfaces
// that explain a load all read one rule. Rationale: README.md's Design notes.

import { modeWithSay, rowTypeOf } from './load-order.js'
import type { InstalledRows, LoadMode, LoadRow } from './load-order.js'
import { unprovenSourceOf } from './records.js'
import type { ContentPointer, NameRecord, RecordType } from './records.js'

/** The row-level type of a record: what decides the rows that may load it. A contenthash takes the type of what it points at; undefined when no row could, because this build does not know the codec. */
export function recordTypeOf (record: Pick<NameRecord, 'type' | 'pointer'>): RecordType | undefined {
  if (record.type !== 'contenthash') return record.type
  const pointer = record.pointer
  switch (pointer.kind) {
    case 'ipfs': case 'ipns-key': case 'dnslink': return 'ipfs'
    case 'swarm': return 'bzz'
    case 'arweave': return 'arw'
    case 'url': return pointer.scheme
    case 'magnet': return 'magnet'
    case 'ethfs': return 'ethfs'
    case 'web3': return 'web3'
    case 'ddoc-root': return 'ddoc'
    case 'link': return 'link'
    case 'unsupported': return undefined
  }
}

/** A string that is equal for two pointers exactly when they name the same thing, so a source is never asked for one twice. */
export function pointerKey (pointer: ContentPointer): string {
  switch (pointer.kind) {
    case 'ipfs': case 'swarm': return `${pointer.kind}:${pointer.cid}`
    case 'ipns-key': return `ipns-key:${pointer.key}`
    case 'dnslink': return pointer.target === undefined ? `dnslink:${pointer.domain}` : `dnslink:${pointer.domain}\n${pointer.target}`
    case 'url': return `url:${pointer.url}`
    case 'arweave': return `arweave:${pointer.id}`
    case 'magnet': return `magnet:${String(pointer.version)}:${pointer.infohash}`
    case 'ethfs': return `ethfs:${pointer.pointer}`
    case 'web3': return `web3:${pointer.chain}:${pointer.address}`
    case 'ddoc-root': return `ddoc-root:${pointer.bundleHash}`
    case 'link': return `link:${pointer.url}`
    case 'unsupported': return `unsupported:${pointer.protocol}`
  }
}

export type WalkStep =
  /** `checked`: the source can check what it serves against what the name says. An `https` or `http` row can lack that, and so is any row's record that an Ethereum node or an installed name resolver said without proving it (`unprovenBy`, its name). */
  | { readonly kind: 'try', readonly row: string, readonly record: NameRecord, readonly checked: boolean, readonly unprovenBy?: string }
  /** The row is set to Ask: the walk stops here, and the person is offered the row. */
  | { readonly kind: 'ask', readonly row: string, readonly records: readonly NameRecord[] }

/**
 * The transports a load nothing can check arrives over, in the order the shell stamps them: a hold on sources nothing can check, and a
 * person's confirmation to keep a grant, are each for one of them. `node` is a load whose first pointer an Ethereum node or an installed name
 * resolver said without proving it, over whatever row, for it chose what the files are checked against.
 */
export const HELD_TRANSPORTS = ['https', 'http', 'node'] as const
export type HeldTransport = typeof HELD_TRANSPORTS[number]

/**
 * The transport an unchecked `step` arrives over: the node or resolver that chose it when one did, else the web server's scheme for a web server's row, and `https` for any
 * other row nothing can check, whose files an integration read from a server; none for a step that can be checked.
 */
export const heldTransportOf = (step: Extract<WalkStep, { kind: 'try' }>): HeldTransport | undefined =>
  step.checked ? undefined : step.unprovenBy !== undefined ? 'node' : step.row === 'https' || step.row === 'http' ? step.row : 'https'

/** Whether a hold on the transports `held` stops the walk at `step`: nothing can check what its source serves, and it arrives over one of them. */
export const isHeldStep = (step: Extract<WalkStep, { kind: 'try' }>, held: readonly HeldTransport[] = []): boolean => {
  const transport = heldTransportOf(step)
  return transport !== undefined && held.includes(transport)
}

/**
 * Whether the walk stops at `step` to offer it: a plain `http` row nothing can check, for a site that keeps data in this browser. The
 * origin's cookies, local storage, IndexedDB and caches are shared by every record that loads the name, and bytes anyone on the
 * network can change would read them. An `https` row is not: its certificate says whose server answered.
 */
export const isDataStep = (step: Extract<WalkStep, { kind: 'try' }>, keepsData: boolean | undefined): boolean => keepsData === true && !step.checked && step.row === 'http'

/**
 * Whether the files a row of record type `type` serves can be checked against what the name says. A web server's cannot unless the name
 * has a DDOC record, and a contract an integration reads (`web3`) never can: no hash of the page is in the record. Nothing can when an Ethereum node or an installed name
 * resolver that did not prove its answer is what said where `record` points: it chose the content, so its hash or its DDOC record proves nothing about the name.
 */
export const isCheckedSource = (type: RecordType | undefined, hasDdoc: boolean, record?: NameRecord): boolean =>
  (record === undefined || unprovenSourceOf(record.provenance) === undefined) && type !== 'web3' && ((type !== 'https' && type !== 'http') || hasDdoc)

/** The step that loads `record` through the row `row` of record type `type`, `hasDdoc` saying whether the name has a DDOC record. */
export function tryStep (row: string, type: RecordType | undefined, record: NameRecord, hasDdoc: boolean): Extract<WalkStep, { kind: 'try' }> {
  const unprovenBy = unprovenSourceOf(record.provenance)
  return { kind: 'try', row, record, checked: isCheckedSource(type, hasDdoc, record), ...(unprovenBy !== undefined && { unprovenBy }) }
}

export interface WalkPlan {
  readonly steps: readonly WalkStep[]
  /** Every (row, record) pair the order could load, including those past an Ask row where the plan ends. */
  readonly candidates: readonly { readonly row: string, readonly record: NameRecord }[]
}

export interface WalkOptions {
  /** The rows some installed source loads for. A row outside it is skipped. */
  readonly gathered: ReadonlySet<string>
  /** The rows installed integrations brought, with the type of record each loads; a row of the order that is neither built in nor here is skipped. */
  readonly installed?: InstalledRows
  /** Rows the person said yes to for this load: tried first, as On. */
  readonly consented?: ReadonlySet<string>
  /** The row the person chose for the site (`LoadChoice.from`): it goes first, as On even when the table has it Off. */
  readonly prefer?: string
  /** Keeps the first record whose own type this is (`contenthash` is the owner's), so an update check compares like with like. */
  readonly only?: RecordType
}

const isOwnerRecord = (record: NameRecord): boolean => record.type === 'contenthash' && record.provenance.via !== 'address'

/** The steps that load `records` through `order`. The rules are the Design notes of this directory's README. */
export function planWalk (records: readonly NameRecord[], order: readonly LoadRow[], options: WalkOptions): WalkPlan {
  const ownerOn = order.some((row) => row.id === 'owner' && row.mode === 'on')
  const hasDdoc = records.some((record) => record.type === 'ddoc')
  let usable = records.filter((record) => {
    const type = recordTypeOf(record)
    return type !== undefined && type !== 'ddoc' && type !== 'link' && (ownerOn || !isOwnerRecord(record))
  })
  if (options.only !== undefined) {
    const first = usable.find((record) => record.type === options.only)
    usable = first === undefined ? [] : [first]
  }

  const rows = order.flatMap((row) => {
    const type = rowTypeOf(row.id, options.installed)
    return row.id !== 'owner' && type !== undefined && options.gathered.has(row.id) ? [{ id: row.id, type, mode: row.mode }] : []
  })
  const promoted = [
    ...rows.filter((row) => options.consented?.has(row.id) === true),
    ...rows.filter((row) => row.id === options.prefer && options.consented?.has(row.id) !== true)
  ].map((row) => row.id)
  const modeOf = (id: string, listed: LoadMode): LoadMode => modeWithSay(listed, promoted.includes(id))
  const recordsOf = (type: RecordType, withOwner: boolean): NameRecord[] =>
    usable.filter((record) => recordTypeOf(record) === type && (withOwner || !isOwnerRecord(record)))

  const steps: WalkStep[] = []
  const candidates: { row: string, record: NameRecord }[] = []
  const tried = new Set<string>()
  let ended = false
  const tryRecord = (row: { id: string, type: RecordType }, record: NameRecord): void => {
    const key = `${row.id}\n${pointerKey(record.pointer)}`
    if (tried.has(key)) return
    tried.add(key)
    candidates.push({ row: row.id, record })
    if (!ended) steps.push(tryStep(row.id, row.type, record, hasDdoc))
  }
  const ask = (row: { id: string, type: RecordType }): void => {
    const offered = new Map<string, NameRecord>()
    for (const record of recordsOf(row.type, true)) if (!offered.has(pointerKey(record.pointer))) offered.set(pointerKey(record.pointer), record)
    if (ended || offered.size === 0) return
    steps.push({ kind: 'ask', row: row.id, records: [...offered.values()] })
    ended = true
  }

  for (const id of promoted) {
    const row = rows.find((candidate) => candidate.id === id)
    if (row !== undefined) for (const record of recordsOf(row.type, true)) tryRecord(row, record)
  }
  for (const listed of order) {
    if (listed.id === 'owner') {
      if (!ownerOn) continue
      for (const record of usable.filter(isOwnerRecord)) {
        for (const row of rows) if (modeOf(row.id, row.mode) === 'on' && row.type === recordTypeOf(record)) tryRecord(row, record)
      }
      continue
    }
    const row = rows.find((candidate) => candidate.id === listed.id)
    if (row === undefined) continue
    const mode = modeOf(row.id, row.mode)
    if (mode === 'on') for (const record of recordsOf(row.type, false)) tryRecord(row, record)
    else if (mode === 'ask') ask(row)
  }
  return { steps, candidates }
}

/** The share of `remainingMs` the next of `attemptsLeft` attempts may use: the last gets what is left, so a source that stalls cannot spend the time of those after it. */
export function subDeadlineMs (remainingMs: number, attemptsLeft: number): number {
  const remaining = Math.max(0, remainingMs)
  return attemptsLeft <= 1 ? remaining : remaining / attemptsLeft
}
