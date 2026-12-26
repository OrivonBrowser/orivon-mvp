// Which checkpoint the light client starts from, and renewing it at run time when the release's and the stored one have
// both aged out (ADR-0092) or the beacon server has no bootstrap for the one in use (ADR-0098). The choice is the pure rule in checkpoint.ts; the fetch is checkpoint-fetch.ts, one attempt
// at a time with a wait after a failure. No `electron` import: the store, the switch and the notice come in.

import shippedCheckpoint from './mainnet-checkpoint.json'
import { chooseCheckpoint, MAX_CHECKPOINT_AGE_SECONDS, slotTimestamp } from './checkpoint.js'
import type { Checkpoint, CheckpointChoice } from './checkpoint.js'
import { CheckpointFetcher, CutShort, fetchAgreedCheckpoint, MalformedAnswer, NotFoundAnswer } from './checkpoint-fetch.js'
import { problemOf } from '../../protocols/verifier-host/light-client/rpc-failover.js'
import { outcomeOf } from '../../protocols/verifier-host/light-client/server-tally.js'
import type { ServerOutcome } from '../../protocols/verifier-host/light-client/server-tally.js'
import type { FetchOutcome, FetchProblem, ToldSilence } from './checkpoint-fetch.js'
import { beaconJson, clockFetch } from './checkpoint-fetch-net.js'
import { readClocks } from '../../protocols/verifier-host/light-client/clock.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import { shippedCheckpointAgeDays, testBeaconApis, testRootApis } from './test-seam.js'
import { displayEndpoint } from '../../protocols/verifier-host/light-client/endpoint-mask.js'
import type { VerifierStore } from './verifier-store.js'

/** A 404 or a body that does not read is still an answer; an error status is a refusal. */
function beaconOutcome (error: unknown): ServerOutcome {
  if (error instanceof CutShort) return 'cut'
  if (error instanceof NotFoundAnswer || error instanceof MalformedAnswer) return 'answered'
  return error instanceof Error && / answered \d+$/.test(error.message) ? 'refused' : outcomeOf(problemOf(error))
}

const SHIPPED_CHECKPOINT = { root: shippedCheckpoint.root, timestamp: slotTimestamp(shippedCheckpoint.slot) }

export interface RenewalDeps {
  readonly store: () => VerifierStore
  /** Whether the light client is switched off, by the environment or the person: nothing is renewed then. */
  readonly switchedOff: () => boolean
  /** What the view says may have changed. */
  readonly changed: () => void
  /** Whether the host process is running now, as opposed to asleep: only a running host has a configuration to replace. */
  readonly hostRunning: () => boolean
  /** Puts the host to sleep and starts it again, so that its configuration is built with the checkpoint now chosen. */
  readonly restartHost: () => void
  /** A running host that has no checkpoint still has none after an attempt: it is told the reason and when the next one may be. */
  readonly stayedOff?: () => void
  /** The beacon server the light client bootstraps from, when the person named one (`local`: it is on this computer or a home network, so a request to it must not go through a proxy or a tunnel). Absent: Orivon's. */
  readonly consensus?: () => { readonly url: string, readonly local: boolean, readonly fallbacks?: readonly string[] }
  /** Told how each request to one of `servers()` ended, by its place there (from 1): for a bug report. */
  readonly heard?: (place: number, outcome: ServerOutcome) => void
  /** The light client's other servers, asked the time when a lead past a day needs a third operator; `local` names those on this computer or a home network. */
  readonly clockServers?: () => { readonly urls: readonly string[], readonly local: readonly string[] }
}

/** A wall clock that moved this far against the monotonic one was set, or the computer slept: a lead measured before says nothing now. */
const CLOCK_SET_MS = 60_000
/** Under this the person is not told their clock is off. */
const TOLD_LEAD_MS = 60_000

export class CheckpointRenewal {
  private readonly fetcher = new CheckpointFetcher({
    run: async () => await this.attempt(),
    now: () => Date.now()
  })

  /** The last choice made, which a gateway address asks about on every navigation without reading the stored file again. */
  chosen: CheckpointChoice | undefined

  /** The attempt made for a running host, with what follows it. */
  private forHost: Promise<void> | undefined

  /** The root the running host was given, so that a bootstrap failure is held against the checkpoint that caused it. */
  private startedWith: string | undefined

  /** Roots the beacon server has no bootstrap for: none is chosen again in this run. */
  private readonly unserved = new Set<string>()

  /** The server `unserved` was learned from: another server may serve what this one did not. */
  private bootstrapServer: string | undefined

  /** The last lead the beacon servers' time gave, and where the wall clock stood against the monotonic one then. */
  private measured: { readonly leadMs: number, readonly broad: boolean, readonly clock: number } | undefined

  /** Where the wall clock stood against the monotonic one when an attempt failed on a clock too far off, or on a wrong date. */
  private offAt: number | undefined

  constructor (private readonly deps: RenewalDeps) {}

  /** A failure that said the clock is too far off says nothing once the clock has been set: it is forgotten, with its wait. */
  private forgetSetClock (): void {
    if (this.offAt === undefined || Math.abs(Date.now() - performance.now() - this.offAt) <= CLOCK_SET_MS) return
    this.offAt = undefined
    const problem = this.fetcher.lastProblem()
    if (problem === 'clock-off' || problem === 'wrong-date') this.fetcher.reset()
  }

  /**
   * How far this computer's clock is behind the beacon servers', in ms, negative when ahead; 0 until one was measured. It is
   * forgotten when the clock has since been set, or the computer slept, which the monotonic clock does not count.
   */
  private leadMs (): number {
    if (this.measured !== undefined && Math.abs(Date.now() - performance.now() - this.measured.clock) > CLOCK_SET_MS) this.measured = undefined
    return this.measured?.leadMs ?? 0
  }

  /** The lead when three operators agreed on it with none differing, for what a clock moved by two servers alone may not reach; 0 otherwise. */
  broadLeadMs (): number {
    const leadMs = this.leadMs()
    return this.measured?.broad === true ? leadMs : 0
  }

  /** The time the checkpoint's age is judged by: this computer's, corrected by the lead measured from the beacon servers. */
  nowSeconds (): number {
    return Math.floor((Date.now() + this.leadMs()) / 1000)
  }

  /** The lead to tell the person of: the one applied, or the one too large to apply that the last attempt failed on. Undefined under a minute. */
  clockLeadMs (): number | undefined {
    this.forgetSetClock()
    const leadMs = this.fetcher.lastProblem() === 'clock-off' ? this.fetcher.lastLeadMs() ?? 0 : this.leadMs()
    return Math.abs(leadMs) < TOLD_LEAD_MS ? undefined : leadMs
  }

  /** The servers asked; a test build may name its own. */
  servers (): readonly string[] {
    return testBeaconApis() ?? DEFAULT_ENDPOINTS.checkpointBeaconApis
  }

  /** The checkpoint servers asked for a block root alongside them; a test build names its own, or none. */
  rootServers (): readonly string[] {
    return testBeaconApis() === undefined ? DEFAULT_ENDPOINTS.checkpointRootApis : testRootApis() ?? []
  }

  /**
   * The servers that gave nothing to weigh in the last attempt, by the name a person is told: a host, or "your beacon server"
   * for one they named, whose address may hold a key.
   */
  silent (): readonly ToldSilence[] {
    const own = this.deps.consensus?.().url
    const orivons = [...this.servers(), ...this.rootServers()]
    return this.fetcher.lastSilent().map(({ server, problem }) => ({ name: server === own && !orivons.includes(server) ? 'your beacon server' : new URL(server).hostname, problem }))
  }

  /** When the servers may be asked again, in epoch ms; a past time when they may now. */
  retryAt (): number {
    return this.fetcher.nextAttemptAt()
  }

  /**
   * A person asked for a name again, or the computer is back online: the wait after a failure ends, unless an attempt began
   * moments ago.
   */
  hurry (): void {
    this.fetcher.hurry()
  }

  /** The computer is back online: the wait after a failure ends, and a running host that was started with no checkpoint has one asked for. */
  networkReturned (): void {
    this.hurry()
    if (this.startedWith === undefined) void this.renewForHost() // orivon:floating-ok -- it catches its own failure
  }

  /** A proxy that refused every request has been signed in to, or is about to ask: what failed at it says nothing of the servers, so nothing is waited out. */
  proxyAnswers (): void {
    this.fetcher.reset()
    this.networkReturned()
  }

  /**
   * For a running host with no usable checkpoint: asks the servers when they may be asked, and restarts the host only when
   * that gave it another checkpoint to start from. Returns the attempt under way, which a load of a name waits for; undefined
   * with none. A host that is not running renews as it starts (`start`). Never rejects.
   */
  renewForHost (): Promise<void> | undefined {
    if (this.forHost !== undefined) return this.forHost
    if (!this.deps.hostRunning() || !this.due()) return undefined
    this.forHost = this.fetcher.renew()
      .then(() => {
        this.forHost = undefined
        const choice = this.choose()
        if (this.deps.hostRunning()) {
          if (!choice.ok) {
            if (this.startedWith === undefined) this.deps.stayedOff?.()
          } else if (choice.checkpoint.root !== this.startedWith) this.deps.restartHost()
        }
        this.deps.changed()
      })
      .catch((error: unknown) => {
        this.forHost = undefined
        console.error('[verifier] could not renew the checkpoint of a running host:', error)
      })
    return this.forHost
  }

  /** The server the light client bootstraps from, and the one whose bootstrap a renewed checkpoint must have; a test build's first server stands in for it. It is the person's own when they named one. */
  consensusRpc (): string {
    return testBeaconApis()?.[0] ?? this.deps.consensus?.().url ?? DEFAULT_ENDPOINTS.consensusRpc
  }

  /** The beacon servers asked for a bootstrap when `consensusRpc()` gives none, as the light client does; a test's servers stand alone. */
  private bootstrapFallbacks (): readonly string[] {
    if (testBeaconApis() !== undefined) return []
    return this.deps.consensus === undefined ? DEFAULT_ENDPOINTS.consensusFallbackRpcs ?? [] : this.deps.consensus().fallbacks ?? []
  }

  /** The release's own checkpoint; a test build may take it to be older than it is. */
  private shipped (): Checkpoint {
    const days = shippedCheckpointAgeDays()
    return days === undefined ? SHIPPED_CHECKPOINT : { root: SHIPPED_CHECKPOINT.root, timestamp: Math.floor(Date.now() / 1000) - Math.round(days * 86_400) }
  }

  /** Chooses afresh from the release's and the stored checkpoint. */
  choose (): CheckpointChoice {
    const server = this.consensusRpc()
    if (this.bootstrapServer !== undefined && this.bootstrapServer !== server) {
      this.unserved.clear()
      this.fetcher.reset()
    }
    this.bootstrapServer = server
    this.chosen = chooseCheckpoint(this.shipped(), this.deps.store().checkpoint(), this.nowSeconds(), MAX_CHECKPOINT_AGE_SECONDS, this.unserved)
    return this.chosen
  }

  /** Chooses the checkpoint the host is started with, and remembers its root. */
  chooseForStart (): CheckpointChoice {
    const choice = this.choose()
    this.startedWith = choice.ok ? choice.checkpoint.root : undefined
    return choice
  }

  /** The age of the newest checkpoint the light client could start from; undefined while it is off or none can start it. */
  usableAgeSeconds (): number | undefined {
    if (this.deps.switchedOff()) return undefined
    const choice = this.choose()
    return choice.ok ? choice.ageSeconds : undefined
  }

  /** Whether a checkpoint the light client can start from is at hand: the choice already made while it is fresh, then the files again; an aged-out one counts as at hand while it can be renewed. */
  canStart (): boolean {
    if (this.deps.switchedOff()) return false
    const { chosen } = this
    if (chosen?.ok === true && this.nowSeconds() - chosen.checkpoint.timestamp <= MAX_CHECKPOINT_AGE_SECONDS) return true
    return this.choose().ok || this.mayYet()
  }

  /** Why the last attempt to renew failed, until one succeeds. */
  problem (): FetchProblem | undefined {
    this.forgetSetClock()
    return this.fetcher.lastProblem()
  }

  /** Whether no checkpoint at hand can be used (aged out, one the beacon server has no bootstrap for, or dated after this computer's clock): the servers are asked. */
  private aged (): boolean {
    if (this.deps.switchedOff()) return false
    this.forgetSetClock()
    // A clock behind the checkpoints is worth asking about too: the servers' time may show they are not ahead of it.
    return !this.choose().ok
  }

  /** Whether a start of the host would renew the checkpoint now: it has aged out, and the servers are not within the wait after a failure. */
  due (): boolean {
    return this.aged() && this.fetcher.mayAttempt()
  }

  /** Whether the host could be started and have a checkpoint: the servers are asked, or are being. */
  mayYet (): boolean {
    return this.aged() && (this.fetcher.mayAttempt() || this.fetcher.busy)
  }

  /** `request` for `url`, noted against the server of `servers()` it asked. */
  private async counted (url: string, request: Promise<unknown>): Promise<unknown> {
    const place = [...this.servers(), ...this.rootServers()].findIndex((server) => url.startsWith(`${server}/`)) + 1
    try {
      const body = await request
      this.deps.heard?.(place, 'answered')
      return body
    } catch (error) {
      this.deps.heard?.(place, beaconOutcome(error))
      throw error
    }
  }

  /**
   * One attempt to fetch a checkpoint, stored as this install's own with the servers of Orivon's that agreed on it, so that
   * Settings can say where it came from. It counts as a success only if a checkpoint the light client can start from is then at hand: a
   * server that hands back a root already given up (a backend that disagrees with the one that answered before) is a failed
   * attempt, and waits as one.
   */
  private async attempt (): Promise<FetchOutcome> {
    const consensus = this.consensusRpc()
    // Only the person's own server can be local; a test build's stand-in beacon servers are asked as they always were.
    const local = testBeaconApis() === undefined && this.deps.consensus?.().local === true ? consensus : undefined
    // Of Orivon's own server only: a person's is alone, and there is nothing to ask ahead of it.
    const remembered = testBeaconApis() === undefined && this.deps.consensus?.().url === DEFAULT_ENDPOINTS.consensusRpc
    const started = Date.now()
    const outcome = await fetchAgreedCheckpoint(async (url, heard, arriving) => await this.counted(url, beaconJson(url, local, heard, arriving)), this.servers(), consensus, Math.floor(Date.now() / 1000), {
      rootOnly: this.rootServers(),
      bootstrapFallbacks: this.bootstrapFallbacks(),
      unserved: this.unserved,
      laggards: new Set(remembered && (this.deps.store().beaconSilent(consensus) || this.deps.store().beaconCut(consensus)) ? [consensus] : []),
      otherClocks: async (beacons) => {
        const { urls, local: onThisNetwork } = this.deps.clockServers?.() ?? { urls: [], local: [] }
        const asked = new Set(beacons.map((url) => new URL(url).origin))
        const others = urls.filter((url) => !asked.has(new URL(url).origin))
        return others.length === 0 ? { readings: [], asked: 0 } : await readClocks(others, clockFetch(onThisNetwork))
      },
      onLead: ({ ms: leadMs, broad }) => {
        this.measured = { leadMs, broad, clock: Date.now() - performance.now() }
        if (Math.abs(leadMs) >= TOLD_LEAD_MS) console.log(`[verifier] this computer's clock is ${String(Math.round(leadMs / 1000))} s behind the beacon servers' (negative: ahead); the checkpoint is judged by their time`)
      }
    })
    for (const { server, problem, detail } of outcome.silent ?? []) console.log(`[verifier] checkpoint: ${displayEndpoint(server)} gave nothing to use (${problem}: ${detail})`)
    console.log(`[verifier] checkpoint: ${outcome.ok ? `agreed by ${outcome.checkpoint.servers.map((server) => displayEndpoint(server)).join(' and ')}` : `not fetched (${outcome.problem})`} after ${String(Date.now() - started)} ms`)
    if (!outcome.ok) {
      if (outcome.problem === 'clock-off' || outcome.problem === 'wrong-date') this.offAt = Date.now() - performance.now()
      if (outcome.problem === 'clock-off') console.log(`[verifier] no checkpoint: this computer's clock is ${String(Math.round((outcome.leadMs ?? 0) / 1000))} s behind the beacon servers' (negative: ahead), more than is made up for`)
      return outcome
    }
    if (remembered) {
      if (outcome.silent?.some(({ server, problem }) => server === consensus && problem === 'cut-short') === true) this.deps.store().saveBeaconCut(consensus)
      if (outcome.checkpoint.servers.includes(consensus)) this.deps.store().saveBeaconSilent(consensus, false)
      else if (outcome.silent?.some(({ server, problem }) => server === consensus && problem === 'unreachable') === true) this.deps.store().saveBeaconSilent(consensus, true)
    }
    try {
      const { root, timestamp, servers } = outcome.checkpoint
      // The file is copied into every new profile and private session, so it names Orivon's servers only: the person's own address may hold a key.
      const orivons = [...this.servers(), ...this.rootServers()]
      this.deps.store().saveFetchedCheckpoint({ root, timestamp }, servers.filter((server) => orivons.includes(server)), this.nowSeconds(), this.unserved)
    } catch (error) {
      console.error('[verifier] could not keep the fetched checkpoint:', error)
    }
    return this.choose().ok ? outcome : { ok: false, problem: 'no-bootstrap', ...(outcome.silent !== undefined && { silent: outcome.silent }) }
  }

  /** The light client failed: with no bootstrap for its checkpoint that one is given up; otherwise a host left running long enough for it to age out has one fetched. */
  hostFailed (bootstrapMissing: boolean): void {
    if (bootstrapMissing) this.recoverUnserved()
    else void this.renewForHost() // orivon:floating-ok -- it catches its own failure
  }

  /**
   * The light client reported that the beacon server has no bootstrap for the checkpoint it started from: that root is not
   * chosen again and a fresh checkpoint is fetched at once (within the wait after a failed attempt, that failure stands).
   * The host restarts with the checkpoint now chosen if it is running and was started with another root. Nothing happens
   * when that root was already given up or nothing was started with one. Never rejects.
   */
  recoverUnserved (): void {
    const root = this.startedWith
    if (root === undefined || this.unserved.has(root)) return
    this.unserved.add(root)
    void (this.start() ?? Promise.resolve())
      .then(() => {
        if (this.deps.switchedOff() || !this.deps.hostRunning()) return
        const choice = this.choose()
        if (choice.ok && choice.checkpoint.root !== this.startedWith) this.deps.restartHost()
      })
      .catch((error: unknown) => { console.error('[verifier] could not recover from a checkpoint the beacon server will not bootstrap:', error) })
  }

  /**
   * Starts renewing when no checkpoint at hand can be used, and returns
   * the attempt; undefined when there is nothing to renew. Never rejects.
   */
  start (): Promise<void> | undefined {
    if (!this.aged()) return undefined
    return this.fetcher.renew().then(() => { this.deps.changed() })
  }
}
