// Mounted sites by host and partition, kept a short while so one
// page's many requests read one root without resolving the name for each.
// A partition is the top-level page origin a request came from: a name one
// site's pages opened is cold for every other site, so timing a request
// tells a page nothing about where the person has been (A256).

import { ResolutionError, rootId, SourceOffered } from '../../resolution/records.js'
import type { NameRecord, RecordType } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { ProtocolRegistry, ResolvedName, WalkedSite } from '../../registry.js'
import { Slots } from '../../resolution/slots.js'
import type { FetchRoute, LoadChoice } from '../protocol.js'
import { choiceKey, NO_CHOICE } from './load-choice-of.js'
import { CrossCheck, secondCandidateOf } from './cross-check.js'
import { loadableTypes, servedAs } from './site-facts.js'
import { LoadProgress, NO_PROGRESS, openStep } from '../../resolution/progress.js'
import type { StepHandle } from '../../resolution/progress.js'
import type { TunnelLatch } from '../tunnel-latch.js'

/** A tunnel a load may wait on: what the person calls it, and the latch that says whether a request through it has been answered yet. */
export interface TunnelOfTable {
  readonly name: string
  readonly latch: Pick<TunnelLatch, 'hasAnswered' | 'watch'>
}

/** How long a proven name stays fresh -- served with no re-check at all. */
export const SITE_TTL_MS = 2 * 60_000
/** Past `SITE_TTL_MS` but within this age, a name that once proved keeps
 * being served (a background re-prove runs to refresh it) rather than
 * making every request past the TTL wait on one, or fail outright because
 * a single re-prove attempt hit a transient RPC blip. Real browser caching
 * already works this way (`stale-while-revalidate`); this gives `.eth` the
 * same tolerance instead of a hard cliff at `SITE_TTL_MS`. */
export const STALE_SERVE_MS = 10 * 60_000
/** A failed re-prove is not retried instantly -- this paces the retries a
 * burst of requests past the TTL would otherwise each trigger. */
export const FAILURE_TTL_MS = 5_000
/** A light client fed a lie it keeps rejecting retries for over a minute; a tab gets its answer sooner. */
export const MOUNT_TIMEOUT_MS = 45_000
/** Names kept at once, the least recently used dropped first: any page can make the host look up any number of names. */
export const MAX_SITES = 64
/** What the wait for a tunnel that has answered nothing yet says: the first connection through it is the slow one. */
const CONNECTING_WORDS = 'Opening the first connection; this can take a minute or more'
/** After the deadline aborts a mount, how long the mount has to say why it stopped before the deadline answers for it. */
const ABORT_GRACE_MS = 200
/** Names being proven at once. The rest wait, inside their own deadline. */
export const MAX_CONCURRENT_MOUNTS = 4
/** How many names one principal's reads may have being proven at once, in a table that gives each partition a share: a principal that asks for many names nobody serves fills its own queue, not the slots every other principal's reads wait for. */
export const MAX_MOUNTS_PER_PRINCIPAL = 1

/** What a mount was doing when its time ran out: the log says it, so a name that never loads says where it stopped. */
type MountStage = 'waiting for a free slot' | 'proving the name' | 'loading its content'

export interface SiteRecord {
  readonly site: MountedSite
  readonly resolver: string
  readonly mountedAt: number
  /** Every (row, record) pair the order could load for this mount. */
  readonly candidates: WalkedSite['candidates']
  /** The types of the name's records some row could load, loaded or not: the rows a person may choose for this site. */
  readonly recordTypes: readonly RecordType[]
  /** Present when the person has the cross-check on for the site: compares the files it serves with a second source's. */
  readonly crossCheck?: CrossCheck
  /** The steps of the load that made this mount, still open when the mount ends: the server lists the document's own step in it and ends it. Absent where nothing is recorded (see `Sites.recorded`) and for a record a re-prove made. */
  readonly progress?: LoadProgress
}

/**
 * A load of records the caller fixed, not of a name to resolve (a page's fetch of a record by its address): `names` stands for the name, and `party` is
 * whom the sources are asked for. The walk takes only a row whose content the core could check, since the answer is for a page.
 */
export interface FixedLoad {
  readonly names: ResolvedName
  readonly party: string
}

interface Entry {
  /** The mount this entry is currently waiting on: the very first one for this key, once there is no `good` yet. Once `good`
   * exists, a request within `SITE_TTL_MS` still reads this directly (it is the already-resolved record), so only the stale
   * case has to look at `good`. */
  settled: Promise<SiteRecord>
  /** Past this, `settled` is no longer served with no check at all. */
  expires: number
  /** True once `settled` has rejected. `expires` then marks when a fresh
   * attempt may start, not "still good". */
  failed: boolean
  /** The last successful mount for this key. Never cleared by a failed
   * re-prove: the whole point of keeping it is to answer with something
   * proven while a retry is pending. Explicit `| undefined`, not an
   * optional property: this codebase's `exactOptionalPropertyTypes`
   * distinguishes "absent" from "present and undefined", and this entry
   * always assigns one or the other rather than omitting the key. */
  good: SiteRecord | undefined
  /**
   * A background re-prove that landed on other bytes than `good` was served from (another root, row or check), kept
   * apart: `good` goes on describing what the open document runs until the person loads the page again.
   */
  moved: SiteRecord | undefined
  /** A re-prove already running -- kept apart from `expires`, so a stale request is served the same fast way whether or not one is in
   * flight (`expires` alone would make the second stale caller wait on a re-prove the first only started as a side effect). It
   * answers the record it found, for a caller that joins it (`proveNow`). */
  revalidating: Promise<SiteRecord> | undefined
  /** Paces a FAILED revalidation's retry; checked only once nothing is
   * currently revalidating. */
  retryAt: number | undefined
  /** Present on a mount held to one record (`LoadChoice.only`), which is what `held` looks for. */
  readonly held?: { readonly host: string, readonly partition: string }
  /** The steps of the mount `settled` first waited on, for a page load that joins it before it ends. Gone once a re-prove replaced the record. */
  progress?: LoadProgress | undefined
}

/** Starts telling main how a page load stands: the steps it has, and each change after. */
export type ProgressPost = (progress: LoadProgress, host: string, partition: string) => void

export class Sites {
  /** In order of last use, oldest first. */
  private readonly entries = new Map<string, Entry>()
  private readonly mounting = new Slots(MAX_CONCURRENT_MOUNTS)
  /** The queue in front of `mounting` of each partition that has a mount running or waiting, when each partition has a share of it. */
  private readonly turns = new Map<string, { readonly slots: Slots, users: number }>()
  /** `proveNow` asks one name at a time: a round of update checks holds one of the mount slots however many apps are open, so a page load never waits behind it. */
  private readonly asking = new Slots(1)
  /** Part of every key, so a mount made under an order the person has since changed is never found. */
  private generation = 0
  /** The loads a page load claimed, whose steps `post` tells main. */
  private readonly claimed = new WeakSet<LoadProgress>()

  constructor (
    private readonly registry: ProtocolRegistry,
    private readonly now: () => number = Date.now,
    /** The wait for one mount, read when the mount starts: a route's patience follows what it has measured. */
    private readonly timeoutMs: number | (() => number) = MOUNT_TIMEOUT_MS,
    /** Told which row is about to load a host's records, before any of its content is fetched, whatever partition the mount is for. Not told of a mount the deadline has already failed. */
    private readonly onRow: (host: string, row: string) => void = () => {},
    /**
     * Whether a mounted site must be mounted again for a page load the person starts: one that a yes loaded for one load (the next load
     * asks again), and one that another row than the person's fresh yes served (the load they asked for).
     */
    private readonly remount: (site: MountedSite, partition: string) => boolean = () => false,
    /** Uses up the person's yes for `row` of the site `partition`, for the walk that stops at that row. */
    private readonly takeConsent: (partition: string, row: string) => boolean = () => false,
    private order: readonly LoadRow[] = DEFAULT_LOAD_ORDER,
    /** The mounts one partition may have being proven at once, of the shared slots; absent, a partition may fill them. A mount kept in no partition is never held to it. */
    private readonly mountsPerPartition?: number,
    /**
     * Tells main how a page load stands once the load claims a mount's steps. Every mount in a partition records its steps and tells no one;
     * the page load that starts it or joins it claims them. Absent: nothing is recorded (the reads of a principal's code are no page load).
     */
    private readonly post?: ProgressPost,
    /** The tunnel this table's loads leave through, when it is one: a watched load that finds it has carried nothing yet lists the wait for it. Absent: a direct table. */
    private readonly tunnel?: TunnelOfTable
  ) {}

  /** The person changed the order: no mount made under the old one is served again. */
  setOrder (order: readonly LoadRow[]): void {
    this.order = order
    this.generation++
    this.entries.clear()
  }

  /**
   * Throws a ResolutionError. With no partition the mount is served once and never kept, nor are its blocks.
   * `retry` is a person's own request for the page (a reload, a click on Try again): it does not replay a
   * remembered failure, and starts the mount again. A mount still running is joined, never restarted.
   * `fresh` is a page load the person started (a tab's document navigation, not a frame's or a file's): it does not reuse a site
   * that `remount` names, nor one that says it holds a newer version (`MountedSite.hasNewer`). `choice` is the person's own for
   * this site: its row is tried first, and the mount is kept apart from the same site mounted under another choice.
   * A mount in a partition records its steps whoever asks for it (a shell read, an update check, a page load), and tells no one. A page
   * load (`fresh`) claims the steps of the mount it starts or joins, from the first of them, and the server then lists the document's own
   * step in them and ends them. One served from a mount whose load already ended starts a load of its own, with no step but its page's.
   */
  async get (host: string, partition: string | undefined, retry = false, fresh = false, choice: LoadChoice = NO_CHOICE, fixed?: FixedLoad): Promise<SiteRecord> {
    if (partition === undefined) return await this.mount(host, undefined, choice, fixed, NO_PROGRESS)
    const key = this.keyOf(partition, host, choice)
    let current = this.entries.get(key)
    if (fresh && current?.good !== undefined && (current.moved !== undefined || current.good.site.hasNewer?.() === true || this.remount(current.good.site, partition))) {
      this.entries.delete(key)
      current = undefined
    }
    const now = this.now()

    if (current !== undefined && current.expires > now && !(retry && current.failed)) {
      this.use(key, current)
      const record = fresh ? await this.forDocument(current.progress, current.settled, host, partition) : await current.settled
      if (fresh) this.tellRow(host, record)
      return record
    }

    // Past the fresh window (or gone/never mounted). A name that has
    // proved before and is not yet too old to serve keeps answering with
    // its last good record while a re-prove runs in the background --
    // never awaited by THIS call.
    if (current?.good !== undefined && now - current.good.mountedAt <= STALE_SERVE_MS) {
      this.use(key, current)
      this.revalidate(current, host, partition, choice, fixed)
      if (fresh) this.tellRow(host, current.good)
      return fresh ? await this.forDocument(current.good.progress, Promise.resolve(current.good), host, partition) : current.good
    }

    const moved = (): ResolutionError => new ResolutionError('unavailable', `${host} now loads from other content: reload the page`)
    // Too old to serve, but the open document still runs it: a request that is not a page load the person started, and finds other
    // bytes, is refused and remembered as `moved`, never swapped in.
    const open = fresh ? undefined : current?.good === undefined ? undefined : current
    if (open?.moved !== undefined && open.retryAt !== undefined && open.retryAt > now) throw moved()
    const progress = this.recorded(partition, fixed)
    if (fresh && progress !== NO_PROGRESS) this.claim(progress, host, partition) // a page load starts this mount: main sees it from its first step
    const mounted = this.mount(host, partition, choice, fixed, progress)
    const settled = open?.good === undefined ? mounted : mounted.then((found) => {
      if (open.good === undefined || servedAs(found) === servedAs(open.good)) return found
      open.moved = found
      open.expires = 0
      open.retryAt = this.now() + SITE_TTL_MS
      this.entries.set(key, open)
      throw moved()
    })
    const entry: Entry = { settled, expires: now + SITE_TTL_MS, failed: false, good: current?.good, moved: undefined, revalidating: undefined, retryAt: undefined, ...(progress !== NO_PROGRESS && { progress }), ...(choice.only !== undefined && { held: { host, partition } }) }
    this.use(key, entry)
    entry.settled.then(
      (record) => { entry.good = record },
      () => {
        entry.failed = true
        entry.expires = this.now() + FAILURE_TTL_MS
      }
    ).catch(() => {}) // the .then() above never itself throws; belt only
    return fresh ? await this.forDocument(progress, entry.settled, host, partition) : await entry.settled
  }

  /** The steps a mount in `partition` records: its own, whoever asked, where main is told of page loads; none where it is not (a mount kept in no partition, a load of records the caller fixed, a table that tells nothing). */
  private recorded (partition: string | undefined, fixed: FixedLoad | undefined): LoadProgress {
    return this.post !== undefined && partition !== undefined && fixed === undefined ? new LoadProgress() : NO_PROGRESS
  }

  /** Starts telling main how `progress` stands, once. */
  private claim (progress: LoadProgress, host: string, partition: string): LoadProgress {
    if (!this.claimed.has(progress)) {
      this.claimed.add(progress)
      this.post?.(progress, host, partition)
    }
    return progress
  }

  /**
   * The record a page load is served, with the steps it lists its document in: those of the mount it starts or joins, claimed while the
   * mount still goes so that main sees each step as it comes, and once it ended, the steps a shell read recorded on its own. A load a page
   * load already ended is not told again: this document starts a load of its own, which has the page step only. A name that fails is told
   * once, as the failure of the page load that found it.
   */
  private async forDocument (progress: LoadProgress | undefined, settled: Promise<SiteRecord>, host: string, partition: string): Promise<SiteRecord> {
    if (this.post === undefined) return await settled
    const recording = progress !== undefined && progress !== NO_PROGRESS ? progress : undefined
    const live = recording !== undefined && recording.snapshot().ended === undefined ? this.claim(recording, host, partition) : undefined
    let record: SiteRecord
    try {
      record = await settled
    } catch (error) {
      if (recording !== undefined) this.claim(recording, host, partition)
      throw error
    }
    const kept = record.progress
    const told = kept !== undefined && this.claimed.has(kept) && kept.snapshot().ended !== undefined
    const mine = live ?? (kept !== undefined && !told ? this.claim(kept, host, partition) : this.claim(new LoadProgress(), host, partition))
    return mine === kept ? record : { ...record, progress: mine }
  }

  /**
   * Tells the observer which row loads `host`. A page load served from a mount made earlier under another choice tells it too: the same
   * site can be on another network now, and the address shows where the page is from.
   */
  private tellRow (host: string, row: string | SiteRecord): void {
    const source = typeof row === 'string' ? row : row.site.servedFrom?.source
    if (source === undefined) return
    try {
      this.onRow(host, source)
    } catch (error) {
      console.error('[verifier] reporting a row failed:', error)
    }
  }

  private keyOf (partition: string, host: string, choice: LoadChoice): string {
    return `${partition} ${host} ${choiceKey(choice)} g${String(this.generation)}`
  }

  /** Starts a background re-prove, unless one is already running or a
   * previous failure's retry delay has not yet passed. */
  private revalidate (entry: Entry, host: string, partition: string, choice: LoadChoice, fixed: FixedLoad | undefined): void {
    if (entry.revalidating !== undefined) return
    if (entry.retryAt !== undefined && entry.retryAt > this.now()) return
    this.reprove(entry, host, partition, choice, fixed).catch(() => {}) // the caller has its answer; a failure reads as `retryAt`
  }

  /** The re-prove running, or a new one. On success, `good` and `settled` move to the fresh record and the TTL resets, when it is the
   * same bytes (root, row, checks); a re-prove that landed elsewhere is kept as `moved`, and the next page load the person starts takes
   * it. On failure, `good` is untouched and a short retry delay paces a burst of stale requests to one re-prove, not one each. */
  private async reprove (entry: Entry, host: string, partition: string, choice: LoadChoice, fixed: FixedLoad | undefined): Promise<SiteRecord> {
    entry.revalidating ??= this.mount(host, partition, choice, fixed, NO_PROGRESS).then(
      (record) => {
        if (entry.good !== undefined && servedAs(record) !== servedAs(entry.good)) {
          // Stale, so no request is served as fresh from `settled`; the next re-prove waits a TTL instead of running on every request.
          entry.moved = record
          entry.expires = 0
          entry.retryAt = this.now() + SITE_TTL_MS
          return record
        }
        // The same bytes: what the cross-check has found so far about them stays with the site.
        const kept = entry.good?.crossCheck === undefined ? record : { ...record, crossCheck: entry.good.crossCheck }
        entry.good = kept
        entry.moved = undefined
        entry.progress = undefined
        entry.settled = Promise.resolve(kept)
        entry.expires = this.now() + SITE_TTL_MS
        entry.retryAt = undefined
        return kept
      },
      (error: unknown) => {
        entry.retryAt = this.now() + FAILURE_TTL_MS
        throw error
      }
    ).finally(() => { entry.revalidating = undefined })
    return await entry.revalidating
  }

  /**
   * The name as it reads now, for a caller asking whether it moved: a kept record cannot answer that, however fresh it is, so this proves
   * the name again under `choice` (an update check is held to the record the app came from), joining a mount already running. Other bytes
   * than the open document came from are kept as `moved` and answered, as `latest` does. Throws a ResolutionError; a name that has just
   * failed is not asked again until its retry delay has passed.
   */
  async proveNow (host: string, partition: string, choice: LoadChoice = NO_CHOICE): Promise<SiteRecord> {
    return await this.asking.run(async () => {
      const key = this.keyOf(partition, host, choice)
      const current = this.entries.get(key)
      if (current?.good === undefined || this.now() - current.good.mountedAt > STALE_SERVE_MS) return await this.latest(host, partition, false, choice)
      const paced = current.revalidating === undefined && current.moved === undefined && current.retryAt !== undefined && current.retryAt > this.now() // a `moved` entry's `retryAt` is TTL pacing, no failure
      if (paced) throw new ResolutionError('unavailable', `${host} could not be verified a moment ago`)
      this.use(key, current)
      return await this.reprove(current, host, partition, choice, undefined)
    })
  }

  /** The load of records the caller fixed (`FixedLoad`), kept in `partition` under `label` as a name's mount is under its host. */
  async getRecords (label: string, load: FixedLoad, partition: string): Promise<SiteRecord> {
    return await this.get(label, partition, false, false, NO_CHOICE, load)
  }

  /**
   * Where the name points now, for a reader that asks where the name is and not what the open document runs (the check that an app
   * has a new version): `get`'s answer, or the record a background re-prove found on other bytes. The document's own files and its
   * evidence stay with `get` and `current`.
   */
  async latest (host: string, partition: string | undefined, retry = false, choice: LoadChoice = NO_CHOICE): Promise<SiteRecord> {
    if (partition === undefined) return await this.get(host, partition, retry, false, choice)
    let record: SiteRecord
    try {
      record = await this.get(host, partition, retry, false, choice)
    } catch (error) {
      const moved = this.entries.get(this.keyOf(partition, host, choice))?.moved
      if (moved === undefined) throw error
      return moved
    }
    return this.entries.get(this.keyOf(partition, host, choice))?.moved ?? record
  }

  /** The site currently mounted for `host` in `partition`, without
   * resolving anything. Serves a stale `good` the same way `get` does, and
   * nothing `get` would refuse to serve. */
  async current (host: string, partition: string, choice: LoadChoice = NO_CHOICE): Promise<SiteRecord | undefined> {
    const entry = this.entries.get(this.keyOf(partition, host, choice))
    return entry === undefined ? undefined : await this.servable(entry)
  }

  /** What `entry` answers with now: its last good record, or the one it is still mounting, and nothing `get` would refuse to serve. */
  private async servable (entry: Entry): Promise<SiteRecord | undefined> {
    const fresh = (record: SiteRecord | undefined): SiteRecord | undefined =>
      record !== undefined && this.now() - record.mountedAt <= STALE_SERVE_MS ? record : undefined
    if (fresh(entry.good) !== undefined) return entry.good
    try {
      return fresh(await entry.settled)
    } catch {
      return undefined
    }
  }

  /**
   * The mount of `host` in `partition` that was held to one record (`LoadChoice.only`) and serves `root`, under no other condition than
   * that: a request that names a root is for the release an update check read (its last proof, `moved` when it landed on other bytes), which
   * the name's walk without the hold may not lead to. Only the shell's own requests make such a mount, so a request cannot reach another's.
   */
  async held (host: string, partition: string, root: string): Promise<SiteRecord | undefined> {
    const names = (record: SiteRecord | undefined): record is SiteRecord =>
      record?.site.root !== undefined && rootId(record.site.root) === root && this.now() - record.mountedAt <= STALE_SERVE_MS
    for (const entry of this.entries.values()) {
      if (entry.held?.host !== host || entry.held.partition !== partition) continue
      if (names(entry.moved)) return entry.moved
      const record = await this.servable(entry)
      if (names(record)) return record
    }
    return undefined
  }

  /** Moves `key` to the newest end, and drops expired failures and the oldest names past the cap. */
  private use (key: string, entry: Entry): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
    const now = this.now()
    for (const [name, kept] of this.entries) {
      if (kept.failed && kept.good === undefined && kept.expires <= now) this.entries.delete(name)
    }
    for (const name of this.entries.keys()) {
      if (this.entries.size <= MAX_SITES) break
      this.entries.delete(name)
    }
  }

  /** Forget every mount, so the next request proves its name again. */
  clear (): void {
    this.entries.clear()
  }

  /** The cross-check of a mounted site: its second source is mounted by itself when the first file is compared, under the partition the site was mounted in. */
  private crossCheckOf (name: string, records: readonly NameRecord[], site: MountedSite, candidates: WalkedSite['candidates'], order: readonly LoadRow[], partition: string, held: Pick<LoadChoice, 'holdUnchecked' | 'holdsSiteData'>): CrossCheck {
    const second = secondCandidateOf(site.servedFrom?.source, candidates, order)
    const hold = { ...(held.holdUnchecked !== undefined && { holdUnchecked: held.holdUnchecked }), ...(held.holdsSiteData === true && { holdsSiteData: true }) }
    const source = second === undefined ? undefined : { row: second.row, mount: async (signal: AbortSignal) => await this.registry.mountCandidate(name, second, records, { signal, partition, ...hold }) }
    return new CrossCheck(source, () => typeof this.timeoutMs === 'function' ? this.timeoutMs() : this.timeoutMs, this.now)
  }

  /** Runs `task` after the earlier mounts of `partition` when each partition has a share, and at once otherwise. */
  private async inTurn<T> (partition: string | undefined, task: () => Promise<T>): Promise<T> {
    if (partition === undefined || this.mountsPerPartition === undefined) return await task()
    let own = this.turns.get(partition)
    if (own === undefined) {
      own = { slots: new Slots(this.mountsPerPartition), users: 0 }
      this.turns.set(partition, own)
    }
    own.users++
    try {
      return await own.slots.run(task)
    } finally {
      own.users--
      if (own.users === 0 && this.turns.get(partition) === own) this.turns.delete(partition)
    }
  }

  /** `progress`: where the mount lists its steps (`recorded`); an update check's re-prove and a mount nobody records list none. */
  private async mount (host: string, partition: string | undefined, choice: LoadChoice, fixed: FixedLoad | undefined, progress: LoadProgress): Promise<SiteRecord> {
    const stopConnecting = this.listConnecting(progress)
    const controller = new AbortController()
    const timeoutMs = typeof this.timeoutMs === 'function' ? this.timeoutMs() : this.timeoutMs
    // The walk's own deadline falls after the abort below, so the row that runs out of time is ended by the abort and keeps its own words.
    const deadlineAt = Date.now() + timeoutMs + ABORT_GRACE_MS
    const order = this.order
    let timer: ReturnType<typeof setTimeout> | undefined
    let stage: MountStage = 'waiting for a free slot'
    const work = this.inTurn(partition, async () => await this.mounting.run(async () => {
      controller.signal.throwIfAborted()
      stage = 'proving the name'
      const resolved = fixed?.names ?? await this.registry.resolve(host, controller.signal, progress)
      stage = 'loading its content'
      const { site, candidates } = await this.registry.walk(resolved.name, resolved.records, {
        order,
        signal: controller.signal,
        deadlineAt,
        progress,
        ...(fixed !== undefined && { party: fixed.party, checkedOnly: true as const }),
        ...(choice.from !== undefined && { prefer: choice.from }),
        ...(choice.only !== undefined && { only: choice.only }),
        ...(choice.holdUnchecked !== undefined && { holdUnchecked: choice.holdUnchecked }),
        ...(choice.holdsSiteData === true && { holdsSiteData: true }),
        ...(partition !== undefined && { partition, consent: (row: string) => this.takeConsent(partition, row) }),
        loading: (row) => {
          if (!controller.signal.aborted) this.tellRow(host, row)
        }
      })
      // A mount with no partition is served once and never kept, so nothing would ever read what its comparisons found.
      const crossCheck = choice.crossCheck && partition !== undefined ? this.crossCheckOf(resolved.name, resolved.records, site, candidates, order, partition, choice) : undefined
      return { site, resolver: resolved.resolver, mountedAt: this.now(), candidates, recordTypes: loadableTypes(resolved.records), ...(crossCheck !== undefined && { crossCheck }), ...(progress !== NO_PROGRESS && { progress }) }
    }))
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        console.error(`[verifier] a name was not verified within ${String(timeoutMs / 1000)} s while ${stage}`)
        controller.abort()
        // A walk that gives the person a way on when its time runs out (an offer of a source) says so in the instant the abort reaches it.
        work.then(() => {}, (error: unknown) => { if (error instanceof SourceOffered) reject(error) })
        setTimeout(() => { reject(new ResolutionError('unavailable', `${host} could not be verified within ${String(timeoutMs / 1000)} s`)) }, ABORT_GRACE_MS).unref()
      }, timeoutMs)
    })
    try {
      const mounted = await Promise.race([deadline, work])
      return mounted
    } catch (error) {
      progress.end('failed')
      throw error
    } finally {
      clearTimeout(timer)
      // A mount no page load claimed has nobody to show a wait for the tunnel to once it is over.
      if (!this.claimed.has(progress)) stopConnecting()
    }
  }

  /**
   * Watches the tunnel for a load that starts while nobody has used it yet: the wait is listed as the load's first step when a request goes out
   * through the tunnel, and ended at the first answer. The request is not tied to the load, so a load watching a cold tunnel lists the step once any
   * request of the table goes out through it, its own (a name, a record, the document the server reads after the mount) or another load's; a load
   * that sends none before the tunnel answers lists none. The watch lasts until the tunnel answers or the load ends. A joined mount shares the step of
   * the load that began it; a table that is no tunnel's, a tunnel that has answered, and a load nobody watches list none.
   */
  private listConnecting (progress: LoadProgress): () => void {
    const { tunnel } = this
    if (tunnel === undefined || progress === NO_PROGRESS || tunnel.latch.hasAnswered()) return () => {}
    let step: StepHandle | undefined
    const watching: Array<() => void> = []
    const stop = (): void => { watching.splice(0).forEach((off) => { off() }) }
    watching.push(
      tunnel.latch.watch({
        asked: () => {
          if (step !== undefined) return
          step = openStep(progress, { stage: 'route', by: tunnel.name, label: `Connecting through ${tunnel.name}` })
          step?.report(CONNECTING_WORDS)
        },
        answered: () => {
          step?.done('connected')
          stop()
        }
      }),
      progress.onChange(() => { if (progress.snapshot().ended !== undefined) stop() })
    )
    return stop
  }
}

/** What the server asks to mount a site: by the route its fetches take. */
export interface SiteSource {
  get: (host: string, partition: string | undefined, route?: FetchRoute, retry?: boolean, fresh?: boolean, choice?: LoadChoice) => Promise<SiteRecord>
  /** The mount held to one record that serves `root`, when there is one (`Sites.held`). */
  held?: (host: string, partition: string, route: FetchRoute | undefined, root: string) => Promise<SiteRecord | undefined>
}

/** What a page's fetch of a record reads: the records it names, mounted in the partition of the code that asked. */
export interface FixedSites {
  getRecords: (label: string, load: FixedLoad, partition: string, route?: FetchRoute) => Promise<SiteRecord>
}

/** What the server reads: also `latest`, for a request that names the root it reads (an install's), which asks where the name points now. */
export interface ServedSites extends SiteSource {
  latest: (host: string, partition: string | undefined, route?: FetchRoute, retry?: boolean, choice?: LoadChoice) => Promise<SiteRecord>
}
