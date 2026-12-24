// The reads of a name whose last proof is known, started beside the new proof. What an unproved record may do: start the reads its
// proof would start. What it may never do: put a byte, a title, an identity, a level or a word of itself in front of the page or the person.

import { isDeepStrictEqual } from 'node:util'
import type { LoadRow } from '../../resolution/load-order.js'
import { CHECK_WORDS, rowNameOf } from '../../resolution/load-order.js'
import { openStep } from '../../resolution/progress.js'
import type { LoadProgress } from '../../resolution/progress.js'
import type { NameRecord, PointerStep } from '../../resolution/records.js'
import { pointerKey } from '../../resolution/walk.js'
import { LOADING_LABEL } from '../../registry.js'
import type { ProtocolRegistry, ResolvedName, WalkedSite, WalkRequest } from '../../registry.js'
import type { ProvedName } from '../protocol.js'
import { MAX_PROVED_NAMES, MAX_PROVED_NAME_CHARS } from '../protocol.js'
import type { LoadChoice } from '../protocol.js'
import type { WalkTime } from '../../resolution/timing.js'
import { SERVE_BEFORE_PROOF_MS } from './site-limits.js'

/** The records each name's last proof gave, as the host holds them; main keeps them between runs and is told of each change. */
export class ProvedNames {
  private readonly kept: Map<string, ProvedName>
  /** Raised by a change that can make a read already under way the wrong one to use: the tunnel's, a scheme's claim, or a name the person deleted. */
  private changes = 0

  constructor (
    initial: Readonly<Record<string, ProvedName>> | undefined,
    private readonly tell: (host: string, proved: ProvedName | null) => void,
    /** Whether the person's yes to another row is waiting to be used by a load of the space: that load follows the yes, so nothing is read ahead for it. */
    readonly answering: (partition: string) => boolean = () => false
  ) {
    this.kept = new Map(Object.entries(initial ?? {}))
  }

  get epoch (): number { return this.changes }

  get (host: string): ProvedName | undefined { return this.kept.get(host) }

  learn (host: string, proved: ProvedName): void {
    if (JSON.stringify(proved).length > MAX_PROVED_NAME_CHARS) { this.drop(host); return }
    this.kept.delete(host)
    this.kept.set(host, proved)
    for (const oldest of this.kept.keys()) {
      if (this.kept.size <= MAX_PROVED_NAMES) break
      this.kept.delete(oldest)
    }
    this.tell(host, proved)
  }

  /** The person deleted what the browser keeps of `host`: no load under way uses its early read or brings the name back. */
  forget (host: string): void {
    this.changes++
    this.drop(host)
  }

  /** A load found that what is remembered of `host` no longer holds. */
  drop (host: string): void {
    if (this.kept.delete(host)) this.tell(host, null)
  }

  /** Main cleared what it kept: nothing is told back. */
  clear (): void {
    this.kept.clear()
    this.changes++
  }

  /** No read under way is taken from now on; what is remembered stays. */
  abandon (): void { this.changes++ }
}

/** What a record points at and who said it, proven or not. The block it was read at and the nodes it was read through move with every proof. */
function claimOf (record: NameRecord): unknown {
  const { block: _block, provedBy: _through, ...who } = record.provenance as NameRecord['provenance'] & { block?: number, provedBy?: readonly string[] }
  return JSON.parse(JSON.stringify([record.type, record.key ?? null, record.pointer, who]))
}

export function sameRecords (left: readonly NameRecord[], right: readonly NameRecord[]): boolean {
  return left.length === right.length && left.every((record, at) => isDeepStrictEqual(claimOf(record), claimOf(right[at] as NameRecord)))
}

export interface EarlyStart {
  readonly registry: ProtocolRegistry
  /** Absent for a table that remembers nothing. */
  readonly proved: ProvedNames | undefined
  readonly host: string
  /** The load's space: a load kept in none remembers and starts nothing. */
  readonly partition: string | undefined
  /** A load held for the person's permissions, or with a choice of its own, remembers and starts nothing. */
  readonly choice: LoadChoice
  /** The records are fixed by the caller, or are a claimed scheme's: no name of a top-level domain is loaded. */
  readonly fixed: boolean
  /** False for every load but a page load the person started, so that what a file, a frame or a fetch takes tells a page nothing about where the person has been. */
  readonly starts: boolean
  /** Whether a page load waits for this mount, which alone writes what is remembered. Read as the load ends: a page load may join a mount a file started. */
  readonly remembers: () => boolean
  readonly order: () => readonly LoadRow[]
  readonly generation: () => number
  readonly now: () => number
  readonly signal: AbortSignal
  readonly deadlineAt: number
  readonly time: WalkTime
}

/** A page load serves what a reader checked on its own word and names the reader, which main rates for what the page shows: the walk ahead refuses only what nothing checked. */
const WORD_IS_JUDGED_LATER = async (): Promise<boolean> => true

export class EarlyLoad {
  private readonly stop = new AbortController()
  private readonly proved: ProvedNames | undefined
  private readonly entry: ProvedName | undefined
  private readonly running: Promise<WalkedSite | undefined> | undefined
  private failed = false
  private adopted = false
  private readonly generation: number
  private readonly epoch: number

  constructor (private readonly from: EarlyStart) {
    const { choice, partition } = from
    const own = choice.from !== undefined || choice.only !== undefined || choice.holdUnchecked !== undefined || choice.crossCheck
    // Only a top-level-domain name is remembered: main takes no other host.
    const served = from.registry.addresses.servedName(from.host)
    const named = served !== undefined && served.namespace.startsWith('.') && served.name === from.host
    this.proved = own || from.fixed || !named || partition === undefined ? undefined : from.proved
    this.generation = from.generation()
    this.epoch = this.proved?.epoch ?? 0
    this.entry = this.proved?.get(from.host)
    const entry = this.entry
    if (entry === undefined || !from.starts || this.answered() || !this.isFirst(entry.records)) return
    const signal = AbortSignal.any([from.signal, this.stop.signal])
    // Only the row that served last, and the person's "what the owner chose" row, which decides whether the owner's record is read at all.
    const order = from.order().filter((row) => row.id === 'owner' || row.id === entry.servedRow)
    const request: WalkRequest = { order, signal, deadlineAt: from.deadlineAt, time: from.time, checkedOnly: true, readerCounts: WORD_IS_JUDGED_LATER, ...(partition !== undefined && { partition }), ...(entry.row !== undefined && { nameRow: entry.row }), ...(choice.holdsSiteData === true && { holdsSiteData: true }) }
    this.running = from.registry.walk(entry.name, entry.records, request)
      .catch(() => { this.failed = true; return undefined })
  }

  /** Whether the row that served last is On and the first a walk of `records` would try now, so taking its read skips no row the person put before it. */
  private isFirst (records: readonly NameRecord[]): boolean {
    const served = this.entry?.servedRow
    const order = this.from.order()
    if (!order.some((row) => row.id === served && row.mode === 'on')) return false
    const first = this.from.registry.planOf(records, order).steps[0]
    return first?.kind === 'try' && first.row === served
  }

  private answered (): boolean {
    return this.from.partition !== undefined && this.proved?.answering(this.from.partition) === true
  }

  private stands (records: readonly NameRecord[]): boolean {
    return this.generation === this.from.generation() && this.epoch === this.proved?.epoch && !this.answered() && this.isFirst(records)
  }

  /** Whether this load may be served before its proof answers (`SERVE_BEFORE_PROOF_MS`). Asked first, so a load that may not waits for nothing before its proof starts. */
  get servesAhead (): boolean {
    return this.entry !== undefined && this.running !== undefined && this.from.now() - this.entry.at < SERVE_BEFORE_PROOF_MS && this.stands(this.entry.records)
  }

  /** The load served from the early walk before the proof answers, when `servesAhead`; the caller proves the name behind it. */
  async serveAhead (progress: LoadProgress, loading: (row: string) => void): Promise<{ readonly resolved: ResolvedName, readonly walked: WalkedSite } | undefined> {
    const entry = this.entry
    if (entry === undefined || this.running === undefined || !this.servesAhead) return undefined
    const walked = await this.running
    if (walked === undefined || !this.stands(entry.records)) return undefined
    this.adopted = true
    loading(entry.servedRow)
    this.listStep(progress, walked)
    const resolved = { name: entry.name, resolver: entry.resolver, records: entry.records, ...(entry.row !== undefined && { row: entry.row }) }
    return { resolved, walked }
  }

  /** The walk of what the proof gave: the early one when it read what the proof says and nothing has changed, else `walkNow`. */
  async walk (resolved: ResolvedName, progress: LoadProgress, loading: (row: string) => void, walkNow: () => Promise<WalkedSite>): Promise<WalkedSite> {
    const entry = this.entry
    const same = entry !== undefined && entry.row === resolved.row && sameRecords(entry.records, resolved.records)
    if (entry !== undefined && !same && this.from.remembers()) this.proved?.drop(this.from.host)
    if (entry === undefined || this.running === undefined || !same || this.failed || !this.stands(resolved.records)) {
      this.stop.abort()
      return await walkNow()
    }
    loading(entry.servedRow)
    const step = openStep(progress, { stage: 'content', by: rowNameOf(entry.servedRow, this.from.registry.installedRows()), label: LOADING_LABEL })
    const walked = await this.running
    if (walked === undefined || !this.stands(resolved.records)) {
      step?.failed('did not load')
      this.stop.abort()
      return await walkNow()
    }
    this.adopted = true
    step?.done(CHECK_WORDS[walked.site.servedFrom?.checks ?? 'unchecked'].words)
    return this.asProved(walked, resolved.records)
  }

  private listStep (progress: LoadProgress, walked: WalkedSite): void {
    const row = walked.site.servedFrom?.source
    if (row === undefined) return
    openStep(progress, { stage: 'content', by: rowNameOf(row, this.from.registry.installedRows()), label: LOADING_LABEL })?.done(CHECK_WORDS[walked.site.servedFrom?.checks ?? 'unchecked'].words)
  }

  /** The adopted site as the proof's records give it: its evidence names their provenance, and its rows are the whole order's. */
  private asProved (walked: WalkedSite, records: readonly NameRecord[]): WalkedSite {
    const plan = this.from.registry.planOf(records, this.from.order())
    const proved = (step: PointerStep): PointerStep => {
      if (step.step !== 'contenthash') return step
      const record = records.find((each) => isDeepStrictEqual(each.pointer, step.pointer))
      return record === undefined ? step : { ...step, provenance: record.provenance }
    }
    const first = plan.steps[0]
    const key = first?.kind === 'try' ? pointerKey(first.record.pointer) : undefined
    const ask = plan.steps.slice(1).find((later) => later.kind === 'ask' && later.records.some((offered) => pointerKey(offered.pointer) === key))
    return { site: { ...walked.site, pointers: walked.site.pointers.map(proved) }, candidates: plan.candidates, ...(ask?.kind === 'ask' && { askAfter: ask.row }) }
  }

  /** Remembers what a proved load served, when its bytes were checked against what the name says; else forgets the name. */
  learn (resolved: ResolvedName, walked: WalkedSite): void {
    const { proved } = this
    const { host, now } = this.from
    const served = walked.site.servedFrom
    // Deleted or cleared since the load began, or the route changed: nothing of it is kept.
    if (!this.from.remembers() || this.epoch !== proved?.epoch) return
    if (served?.source === undefined || served.checks !== 'verified') { proved.drop(host); return }
    proved.learn(host, { name: resolved.name, resolver: resolved.resolver, ...(resolved.row !== undefined && { row: resolved.row }), records: resolved.records, servedRow: served.source, at: now() })
  }

  /** Ends the early walk with its load, unless the load is served from it. */
  end (): void {
    if (!this.adopted) this.stop.abort()
  }
}
