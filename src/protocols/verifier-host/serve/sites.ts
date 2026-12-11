// Mounted sites by host and partition, kept a short while so one
// page's many requests read one root without resolving the name for each.
// A partition is the top-level page origin a request came from: a name one
// site's pages opened is cold for every other site, so timing a request
// tells a page nothing about where the person has been (A256).

import { ResolutionError, pinnedRootId, SourceOffered } from '../../resolution/records.js'
import type { NameRecord, RecordType } from '../../resolution/records.js'
import type { MountedSite } from '../../resolution/providers.js'
import { DEFAULT_LOAD_ORDER } from '../../resolution/load-order.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { ProtocolRegistry, ResolvedName, WalkedSite } from '../../registry.js'
import { Slots } from '../../resolution/slots.js'
import type { LoadChoice } from '../protocol.js'
import { choiceKey, NO_CHOICE } from './load-choice-of.js'
import { CrossCheck, secondCandidateOf } from './cross-check.js'
import { loadableTypes, servedAs } from './site-facts.js'
import { NO_PROGRESS } from '../../resolution/progress.js'
import type { LoadProgress } from '../../resolution/progress.js'
import { PageLoadSteps } from './page-load-steps.js'
import type { ProgressPost, TunnelOfTable } from './page-load-steps.js'
import { forgetHost, forgetHostsWhere, forgetServedVia, holdFor } from './site-entry.js'
import type { Entry } from './site-entry.js'
import { schemeHold, schemeHostOf, schemeRecord } from './scheme-mount.js'
import { dnsRecordOf, valuesOfDnsName } from '../typed-address.js'
import type { DnsRecordsOf, SchemeMounter } from './scheme-mount.js'
import type { SiteLane } from './site-source.js'
import { SITE_TTL_MS, STALE_SERVE_MS, FAILURE_TTL_MS, MOUNT_TIMEOUT_MS, MAX_SITES, MAX_CONCURRENT_MOUNTS, PAGE_MOUNT_ROOM } from './site-limits.js'

export type { ProgressPost, TunnelOfTable }
export type { FixedSites, ServedSites, SiteLane, SiteSource } from './site-source.js'
export { SITE_TTL_MS, STALE_SERVE_MS, FAILURE_TTL_MS, MOUNT_TIMEOUT_MS, MAX_SITES, MAX_CONCURRENT_MOUNTS, PAGE_MOUNT_ROOM, MAX_MOUNTS_PER_PRINCIPAL, MAX_CONCURRENT_CODE_MOUNTS } from './site-limits.js'

/** After the deadline aborts a mount, how long the mount has to say why it stopped before the deadline answers for it. */
const ABORT_GRACE_MS = 200

/** Why the wait of a mount for the others' places was ended: a page asked for the name it is for. */
const PROMOTED = new Error('a page asked for this name')

/** What a mount was doing when its time ran out: the log says it, so a name that never loads says where it stopped. */
type MountStage = 'waiting for a free slot' | 'proving the name' | 'loading its content'

export interface SiteRecord {
  readonly site: MountedSite
  readonly resolver: string
  /** The handle of the row of the person's order that chose the name's records, when a row did. */
  readonly nameRow?: string
  readonly mountedAt: number
  /** Every (row, record) pair the order could load for this mount. */
  readonly candidates: WalkedSite['candidates']
  /** The types of the name's records some row could load, loaded or not: the rows a person may choose for this site. */
  readonly recordTypes: readonly RecordType[]
  /** The row the person's order asks about after the row that served this site, for the content it served (`WalkedSite.askAfter`). */
  readonly askAfter?: string
  /** Present when the person has the cross-check on for the site: compares the files it serves with a second source's. */
  readonly crossCheck?: CrossCheck
  /** The steps of the load that made this mount, still open when the mount ends: the server lists the document's own step in it and ends it. Absent where nothing is recorded (see `PageLoadSteps.recorded`) and for a record a re-prove made. */
  readonly progress?: LoadProgress
}

/**
 * A load of records the caller fixed, not of a name to resolve (a page's fetch of a record by its address): `names` stands for the name, and `party` is
 * whom the sources are asked for. The walk takes only a row whose content the core could check, since the answer is for a page.
 */
export interface FixedLoad {
  readonly names: ResolvedName
  readonly party: string
  /** Whether the word of the installed reader behind a row counts as the check of its bytes (`WalkRequest.readerCounts`), asked inside the walk so a row whose word does not count is passed over. */
  readonly readerCounts?: (row: string, signal?: AbortSignal) => Promise<boolean>
}

export class Sites {
  /** In order of last use, oldest first. */
  private readonly entries = new Map<string, Entry>()
  private readonly mounting: Slots
  /** The mounts of anything but a page the person opened, in front of `mounting`: they leave its last `PAGE_MOUNT_ROOM` places free. */
  private readonly otherMounting: Slots
  /** The queue in front of `mounting` of each partition that has a mount running or waiting, when each partition has a share of it. */
  private readonly turns = new Map<string, { readonly slots: Slots, users: number }>()
  /** `proveNow` asks one name at a time: a round of update checks holds one of the mount slots however many apps are open, so a page load never waits behind it. */
  private readonly asking = new Slots(1)
  /** Part of every key, so a mount made under an order the person has since changed is never found. */
  private generation = 0
  /** The steps the mounts record and the page loads claim. */
  private readonly steps: PageLoadSteps

  constructor (
    private readonly registry: ProtocolRegistry,
    private readonly now: () => number = Date.now,
    /** The wait for one mount, read when the mount starts: a route's patience follows what it has measured. */
    private readonly timeoutMs: number | (() => number) = MOUNT_TIMEOUT_MS,
    /** Told which row is about to load a host's records, before any of its content is fetched, whatever partition the mount is for, and `undefined` when its name has no records, so no row is tried. Not told of a mount the deadline has already failed. */
    private readonly onRow: (host: string, row: string | undefined) => void = () => {},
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
    post?: ProgressPost,
    /** The tunnel this table's loads leave through, when it is one: a load that finds it has carried nothing yet lists the wait for it. Absent: a direct table. */
    tunnel?: TunnelOfTable,
    /** Mounts a host under a scheme an integration claims through that scheme's row. Absent: such a host is mounted as any other, which finds no resolver for it. */
    private readonly schemes?: SchemeMounter,
    /** The names the table proves at once. */
    mounts = MAX_CONCURRENT_MOUNTS,
    private readonly dnsRecords?: DnsRecordsOf
  ) {
    this.steps = new PageLoadSteps(post, tunnel)
    this.mounting = new Slots(mounts)
    this.otherMounting = new Slots(mounts - PAGE_MOUNT_ROOM)
  }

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
   * step in them and ends them. One served from a mount whose load already ended, or whose mount no page load claimed was over for longer than `JUST_OVER_MS`, starts a load of its own, with no step but its page's.
   * `lane` is `'page'` for a page the person asked to open: the mount it starts proves the name in the places kept for it, and asks an installed
   * resolver for room as such. A request for a page that joins a mount still waiting for one of the places of the other mounts takes it over,
   * since the shell reads the name before it loads the page; one that joins a mount which holds its place keeps the lane it started with.
   * `signal` ends this caller's wait for the mount, with its reason. A mount nobody waits for any more is ended and forgotten, so the places it holds are free at
   * once and the next ask makes it anew: when the last caller of a mount still being made has stopped waiting, or at once for a mount kept in no partition. A
   * caller with no signal waits for as long as the mount runs, and keeps it alive for the others. `unspaced` is a read the shell makes for itself and no page started: it is served a fresh mount of the site, joining one still running, or a stale good record, which it never re-proves, and with none to serve it is mounted as a load with no partition is, once and keeping nothing: it never starts a mount in the site's space, nor leaves a failure under the site's key, since main stamps a site's space only for a page it has a load in flight for; a read that names a page is never `unspaced`.
   */
  async get (host: string, partition: string | undefined, retry = false, fresh = false, choice: LoadChoice = NO_CHOICE, fixed?: FixedLoad, lane?: SiteLane, signal?: AbortSignal, unspaced = false): Promise<SiteRecord> {
    signal?.throwIfAborted()
    if (partition === undefined) return await this.mount(host, undefined, choice, fixed, NO_PROGRESS, lane, undefined, signal)
    const key = this.keyOf(partition, host, choice)
    let current = this.entries.get(key)
    // An own read is served what the site's entry already holds (a fresh entry, or a good record not too old to serve) and nothing else starts under the site's space.
    if (unspaced && !this.holdsForOwnRead(current, retry)) return await this.mount(host, undefined, choice, fixed, NO_PROGRESS, lane, undefined, signal)
    if (fresh && !unspaced && current?.good !== undefined && (current.moved !== undefined || current.good.site.hasNewer?.() === true || this.remount(current.good.site, partition))) {
      this.entries.delete(key)
      current = undefined
    }
    const now = this.now()

    if (current !== undefined && current.expires > now && !(retry && current.failed)) {
      if (lane === 'page') current.toPage?.abort(PROMOTED)
      this.use(key, current)
      const record = await holdFor(this.entries, key, current, fresh ? this.steps.forDocument(current.progress, current.settled, host, partition) : current.settled, signal)
      if (fresh) this.tellRow(host, record)
      return record
    }

    // Past the fresh window (or gone/never mounted). A name that has
    // proved before and is not yet too old to serve keeps answering with
    // its last good record while a re-prove runs in the background --
    // never awaited by THIS call.
    if (current?.good !== undefined && now - current.good.mountedAt <= STALE_SERVE_MS) {
      this.use(key, current)
      if (!unspaced) this.revalidate(current, host, partition, choice, fixed)
      if (fresh) this.tellRow(host, current.good)
      return fresh ? await this.steps.forDocument(current.good.progress, Promise.resolve(current.good), host, partition) : current.good
    }

    // An own read that a clock tick moved past what the entry could serve is still read in no space: nothing below starts a mount under the site's key.
    if (unspaced) return await this.mount(host, undefined, choice, fixed, NO_PROGRESS, lane, undefined, signal)
    const moved = (): ResolutionError => new ResolutionError('unavailable', `${host} now loads from other content: reload the page`)
    // Too old to serve, but the open document still runs it: a request that is not a page load the person started, and finds other
    // bytes, is refused and remembered as `moved`, never swapped in.
    const open = fresh ? undefined : current?.good === undefined ? undefined : current
    if (open?.moved !== undefined && open.retryAt !== undefined && open.retryAt > now) throw moved()
    const progress = this.steps.recorded(fixed === undefined)
    if (fresh && progress !== NO_PROGRESS) this.steps.claim(progress, host, partition) // a page load starts this mount: main sees it from its first step
    const toPage = lane === undefined ? new AbortController() : undefined
    const stop = new AbortController()
    const mounted = this.mount(host, partition, choice, fixed, progress, lane, toPage?.signal, stop.signal)
    const settled = open?.good === undefined ? mounted : mounted.then((found) => {
      if (open.good === undefined || servedAs(found) === servedAs(open.good)) return found
      open.moved = found
      open.expires = 0
      open.retryAt = this.now() + SITE_TTL_MS
      this.entries.set(key, open)
      throw moved()
    })
    const entry: Entry = { host, settled, expires: now + SITE_TTL_MS, failed: false, good: current?.good, moved: undefined, revalidating: undefined, retryAt: undefined, stop, waiters: 0, pending: true, ...(progress !== NO_PROGRESS && { progress }), ...(choice.only !== undefined && { held: { host, partition } }), ...(toPage !== undefined && { toPage }) }
    this.use(key, entry)
    entry.settled.then(
      (record) => {
        entry.pending = false
        entry.good = record
      },
      () => {
        entry.pending = false
        entry.failed = true
        entry.expires = this.now() + FAILURE_TTL_MS
      }
    ).catch(() => {}) // the .then() above never itself throws; belt only
    return await holdFor(this.entries, key, entry, fresh ? this.steps.forDocument(progress, entry.settled, host, partition) : entry.settled, signal)
  }

  /** Whether `entry` serves a read the shell makes for itself with no page behind it: a fresh entry it may join (a failed one only when no retry is asked), or a good record not too old to serve. */
  private holdsForOwnRead (entry: Entry | undefined, retry: boolean): boolean {
    if (entry === undefined) return false
    const now = this.now()
    return (entry.expires > now && !(retry && entry.failed)) || (entry.good !== undefined && now - entry.good.mountedAt <= STALE_SERVE_MS)
  }

  /**
   * Tells the observer which row loads `host`, or `undefined` when its name has no records, so where its page would live is not known. A page load
   * served from a mount made earlier under another choice tells it too: the same site can be on another network now, and the address shows where the page is from.
   */
  private tellRow (host: string, row: string | SiteRecord | undefined): void {
    const source = typeof row === 'object' ? row.site.servedFrom?.source : row
    if (source === undefined && row !== undefined) return
    try {
      this.onRow(host, source)
    } catch (error) {
      console.error('[verifier] reporting a row failed:', error)
    }
  }

  /** A mount of a host under a claimed scheme is also named by the row that is the scheme's now: a mount another row made is not found once the claim moves, forgotten or not. */
  private keyOf (partition: string, host: string, choice: LoadChoice): string {
    const row = this.schemes === undefined ? undefined : schemeHostOf(this.registry.addresses, host)?.claim.by.row
    return `${partition} ${host} ${choiceKey(choice)}${row === undefined ? '' : ` row:${row}`} g${String(this.generation)}`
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
   * evidence stay with `get` and `current`. `unspaced` is `get`'s: the shell's own read that names the root it reads is mounted in no space when there is none to join.
   */
  async latest (host: string, partition: string | undefined, retry = false, choice: LoadChoice = NO_CHOICE, lane?: SiteLane, unspaced = false): Promise<SiteRecord> {
    if (partition === undefined) return await this.get(host, partition, retry, false, choice, undefined, lane)
    let record: SiteRecord
    try {
      record = await this.get(host, partition, retry, false, choice, undefined, lane, undefined, unspaced)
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
      record?.site.root !== undefined && pinnedRootId(record.site.root) === root && this.now() - record.mountedAt <= STALE_SERVE_MS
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

  /** The load the page of `host` in `partition` counts its own files on: that of the latest document it was served (`PageLoadSteps.documentLoad`). */
  documentLoad (host: string, partition: string): LoadProgress | undefined {
    return this.steps.documentLoad(host, partition)
  }

  /** Forget every mount, so the next request proves its name again. */
  clear (): void {
    this.entries.clear()
  }

  /** Forget the mounts of `host` in every partition, so its next request proves the name again; how many were kept. */
  forgetHost (host: string): number {
    return forgetHost(this.entries, host)
  }

  /** Forgets the mounts of every host `matches`, in every partition: the claim of a scheme moved to another row or went, so what its row served is not served again; how many were kept. */
  forgetWhere (matches: (host: string) => boolean): number {
    return forgetHostsWhere(this.entries, matches)
  }

  /** Forgets the mounts that read their bytes through an integration of `rows`, whatever their host: the claim of the scheme it served moved to another row or went (a name's page is served at the name's own address); how many were kept. */
  forgetServedVia (rows: ReadonlySet<string>): number {
    return forgetServedVia(this.entries, rows)
  }

  /** The cross-check of a mounted site: its second source is mounted by itself when the first file is compared, with no space of the page's (see serve/DESIGN.md). */
  private crossCheckOf (name: string, records: readonly NameRecord[], site: MountedSite, candidates: WalkedSite['candidates'], order: readonly LoadRow[], held: Pick<LoadChoice, 'holdUnchecked' | 'holdsSiteData'>): CrossCheck {
    const second = secondCandidateOf(site.servedFrom?.source, candidates, order)
    const hold = { ...(held.holdUnchecked !== undefined && { holdUnchecked: held.holdUnchecked }), ...(held.holdsSiteData === true && { holdsSiteData: true }) }
    const source = second === undefined ? undefined : { row: second.row, mount: async (signal: AbortSignal) => await this.registry.mountCandidate(name, second, records, { signal, ...hold }) }
    return new CrossCheck(source, () => typeof this.timeoutMs === 'function' ? this.timeoutMs() : this.timeoutMs, this.now)
  }

  /**
   * Runs `task` in one of the places for mounts: any of them for a page the person opened, and the ones `PAGE_MOUNT_ROOM` leaves for every other.
   * `toPage` aborts the wait of a mount that is still queued for the others' places, and it then queues for any place as a page does.
   */
  private async inPlace<T> (lane: SiteLane | undefined, task: () => Promise<T>, toPage?: AbortSignal): Promise<T> {
    if (lane === 'page') return await this.mounting.run(task)
    try {
      return await this.otherMounting.run(async () => await this.mounting.run(task), toPage)
    } catch (error) {
      if (error !== PROMOTED) throw error
      return await this.mounting.run(task)
    }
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

  /** `progress`: where the mount lists its steps (`PageLoadSteps.recorded`); an update check's re-prove and a mount nobody records list none. */
  private async mount (host: string, partition: string | undefined, choice: LoadChoice, fixed: FixedLoad | undefined, progress: LoadProgress, lane?: SiteLane, toPage?: AbortSignal, stop?: AbortSignal): Promise<SiteRecord> {
    const stopConnecting = this.steps.listConnecting(progress)
    const controller = new AbortController()
    // What ends the mount: its own deadline, and the caller (or the last of the callers) that no longer waits for it.
    const stopped = stop === undefined ? controller.signal : AbortSignal.any([controller.signal, stop])
    const timeoutMs = typeof this.timeoutMs === 'function' ? this.timeoutMs() : this.timeoutMs
    // The walk's own deadline falls after the abort below, so the row that runs out of time is ended by the abort and keeps its own words.
    const deadlineAt = Date.now() + timeoutMs + ABORT_GRACE_MS
    const order = this.order
    let timer: ReturnType<typeof setTimeout> | undefined
    let stage: MountStage = 'waiting for a free slot'
    // The requests of the proof and the walk are this load's own, so a tunnel that has answered nothing yet is waited on by this load alone.
    const work = this.steps.asLoad(progress, async () => await this.inTurn(partition, async () => await this.inPlace(lane, async () => {
      stopped.throwIfAborted()
      const claimed = fixed === undefined && this.schemes !== undefined ? schemeHostOf(this.registry.addresses, host) : undefined
      // A typed DNS name is the record it leaves for the host to look up, loaded through the rows as any name's record is: the row is never asked about the DNS name.
      const named = claimed === undefined ? undefined : dnsRecordOf(this.registry.addresses, claimed.claim, claimed.name)
      if (claimed !== undefined && this.schemes !== undefined && named === undefined) {
        const held = schemeHold(claimed, choice.holdUnchecked)
        if (held !== undefined && this.schemes.through === undefined) throw held
        stage = 'loading its content'
        // A typed address names no row: where the mounter reads it through the person's rows it does so in this table's order, as a name's record is.
        const rows = { order, deadlineAt, consent: (row: string) => partition !== undefined && this.takeConsent(partition, row), ...(choice.from !== undefined && { prefer: choice.from }) }
        const mounted = this.schemes.through === undefined ? await this.schemes.mount(claimed.scheme, claimed.name, partition, stopped, progress, choice.scope) : await this.schemes.through(claimed.scheme, claimed.name, partition, stopped, progress, choice.scope, rows)
        return schemeRecord(mounted, claimed, this.now(), progress, held)
      }
      stage = 'proving the name'
      const served = lane ?? (toPage?.aborted === true ? 'page' : undefined)
      const resolved = fixed?.names ?? (claimed !== undefined && named !== undefined ? { name: claimed.name, resolver: claimed.claim.by.row, records: await valuesOfDnsName(named, claimed.scheme, stopped, this.dnsRecords) } : undefined) ?? await this.registry.resolve(host, stopped, progress, served === undefined ? undefined : { lane: served }).catch((error: unknown) => {
        if (!stopped.aborted) this.tellRow(host, undefined)
        throw error
      })
      stage = 'loading its content'
      const { site, candidates, askAfter } = await this.registry.walk(resolved.name, resolved.records, {
        order,
        signal: stopped,
        deadlineAt,
        progress,
        ...(fixed !== undefined && { party: fixed.party, checkedOnly: true as const, ...(fixed.readerCounts !== undefined && { readerCounts: fixed.readerCounts }) }),
        ...(choice.from !== undefined && { prefer: choice.from }),
        ...(choice.only !== undefined && { only: choice.only }),
        ...(choice.holdUnchecked !== undefined && { holdUnchecked: choice.holdUnchecked }),
        ...(choice.holdsSiteData === true && { holdsSiteData: true }),
        ...(resolved.row !== undefined && { nameRow: resolved.row }),
        ...(partition !== undefined && { partition, consent: (row: string) => this.takeConsent(partition, row) }),
        loading: (row) => {
          if (!stopped.aborted) this.tellRow(host, row)
        }
      })
      // A mount with no partition is served once and never kept, so nothing would ever read what its comparisons found.
      const crossCheck = choice.crossCheck && partition !== undefined ? this.crossCheckOf(resolved.name, resolved.records, site, candidates, order, choice) : undefined
      return { site, resolver: resolved.resolver, ...(resolved.row !== undefined && { nameRow: resolved.row }), mountedAt: this.now(), candidates, recordTypes: loadableTypes(resolved.records), ...(askAfter !== undefined && { askAfter }), ...(crossCheck !== undefined && { crossCheck }), ...(progress !== NO_PROGRESS && { progress }) }
    }, toPage)))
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
      this.steps.finished(progress, stopConnecting)
    }
  }
}
