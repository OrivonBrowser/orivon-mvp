// Helios, the Ethereum light client, behind the EIP-1193 provider the ENS
// resolver reads through. Before Helios loads, this process's global fetch
// becomes the light client's allowlisted one, and WebSocket is removed:
// Helios reaches the network only through globals, and nothing else here
// uses them. DESIGN.md covers the four wrappers it needs.

import type { Hex } from 'viem'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { withTimeout } from '../../../../protocols/resolution/timing.js'
import { CHAIN_PARAMS } from '../chain-params.js'
import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { CLIENT_FACTORIES } from './client-factories.js'
import type { ClientFactory } from './client-factories.js'
import type { Helios } from './client-factories.js'
import { clockJump, correctedNow, heliosClockHeld, heliosClockLead, heliosClockWanted, installHeliosClock, leaveHeliosClock, measureClockLead, setHeliosClockLead } from './clock.js'
import type { ClockLead } from './clock.js'
import { dispatcher } from './lane-dispatcher.js'
import type { Lane } from './lane-dispatcher.js'
import { UNTRUSTED_REASON, certificateDates, wrongDateReason } from './cert-dates.js'
import { checkChain, wrongChainText } from './chain-check.js'
import { maskEndpoint } from '../../../../protocols/servers/endpoint-mask.js'
import { ServerTroubles, withServerTroubles } from './server-troubles.js'
import { CLOCK_AHEAD_REASON, CLOCK_BEHIND_REASON, CUT_SHORT_REASON, NO_BLOCK_REASON, bootstrapFetchFailed, bootstrapMissing, clockBehind, failureCode, heliosError, noBlockGiven, olderHeadReason, outOfSync, serverBehindReason, syncWords } from './helios-errors.js'
import { laneNames, publicText } from './lane-names.js'
import type { ClientLane } from './lane-names.js'
import { DIRECT_LIGHT_CLIENT_PACE } from './pace.js'
import type { LightClientPace } from './pace.js'
import { OLD_FINALITY } from './beacon-failover.js'
import { OlderHead } from './older-head.js'
import { pinnedReads } from './pinned-reads.js'
import { failoverRpc } from './rpc-failover.js'
import { reachingBeacon } from './beacon-reach.js'
import { ASK_FEE_HISTORY_METHOD, ASK_LOGS_METHOD, askServersForFeeHistory, askServersForLogs } from './server-ask.js'
import { SEND_METHOD, createSingleSend } from './single-send.js'
import { serverReads } from './server-reads.js'
import { outcomeOf, ServerTally } from './server-tally.js'
import type { ServerOutcome, ServerRole } from './server-tally.js'
import { BLOCK_ROOT_PATTERN } from './protocol.js'
import type { TunnelRoute } from '../../../../protocols/verifier-host/protocol.js'
import type { LightClientReport, LightClientConfig, LightClientState } from './protocol.js'
import type { LightClient } from './protocol.js'

/** How long a `.eth` load waits for the first sync before "cannot verify yet", with no tunnel (pace.ts holds the tunnel's). */
export const SYNC_WAIT_MS = DIRECT_LIGHT_CLIENT_PACE.syncWaitMs
const SYNC_TIMEOUT_MS = 5 * 60_000
const FIRST_RETRY_MS = 5_000
const MAX_RETRY_MS = 5 * 60_000
/** A read that finds the client failed starts a new attempt at once when the last one ended longer ago than this. */
export const RETRY_GAP_MS = 5_000
const REFRESH_MS = 60_000
/** How soon a failed refresh tries again -- much sooner than a full
 * `REFRESH_MS` interval, so a transient RPC blip clears well within its own
 * grace window below rather than waiting out the ordinary cadence. */
export const REFRESH_RETRY_MS = 5_000
/** A failed head read this soon after the last SUCCESSFUL one leaves the
 * client `synced` -- one bad RPC call must not fail every `.eth` mount until
 * the next refresh when the head this process already proved is still
 * fresh enough to keep answering with. */
const HEAD_GRACE_MS = 2 * 60_000

function message (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function notSyncedReason (state: LightClientState, olderThanAccepted: number | undefined): string {
  if (state.state !== 'failed') return olderThanAccepted === undefined ? 'Helios is still syncing; reload in a moment' : olderHeadReason(olderThanAccepted)
  const retry = state.retryAt === undefined ? '' : `; it tries again in ${String(Math.max(1, Math.ceil((state.retryAt - Date.now()) / 1000)))} s`
  return `Helios failed: ${state.reason}${retry}`
}

async function finalizedTimestamp (helios: Helios): Promise<number | undefined> {
  const block = await helios.request({ method: 'eth_getBlockByNumber', params: ['finalized', false] }) as { timestamp?: unknown } | null
  return typeof block?.timestamp === 'string' ? Number(BigInt(block.timestamp)) : undefined
}

/**
 * Helios's WASM timer panics, taking the whole client down, the first time
 * a consensus request fails, unless it finds a worker-like global scope.
 */
function installTimerScope (): void {
  const scope = class WorkerGlobalScope {
    static [Symbol.hasInstance] (value: unknown): boolean { return value === globalThis }
  }
  Object.defineProperty(globalThis, 'WorkerGlobalScope', { value: scope, configurable: true, writable: true })
}

export type { ClientLane }

/** Asks for a checkpoint to start from, as the shell is asked; undefined when there is none, and the config's stands. */
export type CheckpointRenewal = () => Promise<string | undefined>

/**
 * `renewal`, for a client whose servers bootstrap only a checkpoint finalized minutes ago (a test network's), is asked for the checkpoint
 * at each start and each retry, so a retry begins from one the servers still hold; without it the config's checkpoint is used every time.
 */
export function startHeliosLightClient (config: LightClientConfig, plainFetch: WebFetch, report: (message: LightClientReport) => void, route: 'direct' | ClientLane = 'direct', pace: LightClientPace = DIRECT_LIGHT_CLIENT_PACE, renewal?: CheckpointRenewal, factory?: ClientFactory, oneConnection?: WebFetch): LightClient {
  if (!BLOCK_ROOT_PATTERN.test(config.checkpoint)) throw new Error(`not a checkpoint: ${config.checkpoint}`)
  const primary = config.executionRpcs[0]
  if (primary === undefined) throw new Error('no execution RPC configured')
  const network = config.network ?? 'mainnet'
  const chain = CHAIN_PARAMS[network]
  const makeClient = factory ?? CLIENT_FACTORIES[network]
  if (makeClient === undefined) throw new Error(`this build has no light client for ${chain.name}`)
  installTimerScope()
  installHeliosClock()
  if (config.clockLeadMs !== undefined) setHeliosClockLead(config.clockLeadMs, network)
  const dates = certificateDates()
  const fetch = dates.watch(plainFetch)
  const names = laneNames(route, network)
  const tally = new ServerTally()
  let tallyChanged = false
  const sendTally = (): void => {
    if (!tallyChanged) return
    tallyChanged = false
    report({ type: 'eth-servers', servers: tally.snapshot() })
  }
  const noteServer = (role: ServerRole, place: number, outcome: ServerOutcome): void => {
    const atOnce = tally.note(role, place, outcome)
    tallyChanged = true
    if (atOnce) sendTally()
  }
  /** The execution servers in use: all of them, less those found on another chain. */
  let asked = config.executionRpcs
  /** A page's signed transaction, sent once to the first of `asked` that answered lately (`single-send.ts`), never through the failover below. */
  const broadcast = createSingleSend(() => asked, fetch)
  /** The last trouble each execution server was seen in during this attempt to start, by address: a status or a code, never the address or a server's text. */
  const problems = new Map<string, string>()
  /** What the servers answered badly while a read was being answered, so a read that fails can say which of them, and why. */
  const troubles = new ServerTroubles()
  const noteProblem = (endpoint: string, problem: string | undefined): void => {
    noteServer('execution', config.executionRpcs.indexOf(endpoint) + 1, outcomeOf(problem))
    if (problem === undefined) problems.delete(endpoint)
    else problems.set(endpoint, problem)
    broadcast.heard(endpoint, problem)
    troubles.heard(endpoint, problem)
    report({ type: 'server', problem })
  }
  /** A server that hangs shows nowhere else: the request it held is answered by another, and the name loads. One line when it is set aside, not one per request. */
  const noteCooling = (endpoint: string, why: string, forMs: number): void => {
    const others = asked.length > 1 ? `; the others are asked first for ${String(Math.ceil(forMs / 1000))} s` : ''
    console.error(`[verifier] an execution server (${maskEndpoint(endpoint)}) ${why}${others}`)
  }
  const beacons = [config.consensusRpc, ...(config.consensusFallbackRpcs ?? [])]
  const timing = { hedgeAfterMs: pace.rpcHedgeMs, attemptTimeoutMs: pace.rpcAttemptTimeoutMs }
  /** What the servers said of a block by its hash, kept for the next call that needs it (`pinned-reads.ts`). */
  const pinned = pinnedReads()
  const executionFetch = (servers: readonly string[]): WebFetch => pinned.wrap(failoverRpc(servers, fetch, noteProblem, timing, noteCooling))
  /** A bug report counts each beacon server by its place in the list, as it does the execution servers. An old finality update is an answer: the server was reached and said something true. */
  const noteBeacon = (server: string, problem: string | undefined): void => {
    noteServer('consensus', beacons.indexOf(server) + 1, outcomeOf(problem === OLD_FINALITY ? undefined : problem))
  }
  /** Whether the servers have said what the time is, so the age of a fallback's block is not judged by this computer's clock alone. */
  let timeKnown = false
  /** Ethereum mainnet's alone, and only with a fallback to follow: a person's own beacon server has none. */
  const olderHead = network === 'mainnet' && beacons.length > 1
    ? new OlderHead(async () => timeKnown || await measureLead([...beacons.slice(1), ...config.executionRpcs]) !== undefined)
    : undefined
  /** Any other client of Ethereum's build reads the same clock: while it runs, that clock tells the true time. */
  const trueTime = {}
  const wantTrueTime = (): void => { if (olderHead === undefined && network !== 'gnosis') heliosClockWanted(trueTime, Number.POSITIVE_INFINITY) }
  const { viaConsensus, reach } = reachingBeacon({ servers: beacons, name: names.consensus, fetch, pace, config, report, network, note: noteBeacon, finality: olderHead === undefined ? undefined : async (text, firstAnswered) => { await olderHead.served(text, firstAnswered) }, oneConnection, allCut: () => { settle() } })
  const lane: Lane = { ...names, viaConsensus, viaExecution: executionFetch(asked) }
  // A client of this route started before is replaced: only one lives in a process.
  const lanes = dispatcher().lanes
  const earlier = lanes.findIndex((other) => other.execution === lane.execution)
  if (earlier >= 0) lanes.splice(earlier, 1)
  lanes.push(lane)
  Object.defineProperty(globalThis, 'WebSocket', { value: undefined, configurable: true, writable: true })

  let state: LightClientState = { state: 'starting' }
  /** Set by `stop`: nothing is scheduled, started or reported after it. */
  let stopped = false
  /** The timer of the next refresh, and of the next try after a failed start, so `stop` can take them back. */
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let helios: Helios | undefined
  /** Reads waiting for the sync under way: woken when it succeeds or fails, or the client is given back. */
  const waiters = new Set<() => void>()
  const settle = (): void => {
    for (const wake of waiters) wake()
    waiters.clear()
  }
  /** The attempt the schedule makes next, while the client is failed, and when the last one ended (monotonic). */
  let next: { readonly attempt: number, readonly timer: ReturnType<typeof setTimeout> } | undefined
  let failedAt = 0
  let lastCheckpoint: string | undefined
  /** The local clock time of the last SUCCESSFUL head read -- not the
   * block's own timestamp, which is chain time and does not move with a
   * skewed local clock the same way. */
  let lastHeadReadAt: number | undefined
  /** Refresh failures since the last success. Reset on every success --
   * this is "since success", not "ever", so a client that has been failing
   * for a while and then recovers gets full tolerance again immediately. */
  let consecutiveFailures = 0
  /** Whether a failure for a clock behind or ahead of the chain has already been answered with an immediate second try. */
  let clockRetried = false
  /** Whether the lead may be wrong and the servers are still to be asked: set by a clock set back, or set forward with a lead lent, or a stall with a lead lent, or a refresh that found the head too old; cleared once they have answered. */
  let recheckDue = false
  /** Whether the lead lent rests on three operators with none differing (`ClockLead.broad`). */
  let leadBroad = false
  /** The monotonic time of the last measurement, so a due one is tried at most once a `REFRESH_MS`. */
  let lastMeasuredAt = Number.NEGATIVE_INFINITY

  const setState = (next: LightClientState): void => {
    if (stopped) return
    state = next
    sendTally()
    report({ type: 'status', status: next })
  }

  /** Helios's words, or a fetch's, as they may be shown or logged: the lane names read as the servers, masked, with no key in them. */
  const clean = (text: string): string => publicText(text, names, config, asked)
  const cleaned = (error: unknown): unknown => {
    if (!(error instanceof Error)) return error
    const text = clean(error.message)
    return text === error.message ? error : new Error(text)
  }
  /** The trouble of every execution server in use, when each has one and they are the person's own: the answer to "which server broke". */
  const ownTrouble = (): string | undefined => {
    if (config.ownServers?.execution !== true || asked.length === 0 || !asked.every((endpoint) => problems.has(endpoint))) return undefined
    return asked.map((endpoint) => `${maskEndpoint(endpoint)} ${problems.get(endpoint) ?? ''}`).join('; ')
  }
  const reportedWrongChain = new Set<string>()
  /** Whether this attempt failed because none of the execution servers the person named is of the chain. */
  let noneOfTheChain = false
  /** Whether this attempt failed because the consensus server the person named gave no checkpoint, and none may come from another server. */
  let noOwnCheckpoint = false
  /** Drops a server of the person's that is not of the chain the client follows, and fails the start when none is. */
  const dropWrongChain = async (): Promise<void> => {
    if (config.ownServers?.execution !== true) return
    const { usable, wrong } = await checkChain(config.executionRpcs, fetch, chain)
    // The failover keeps what it learned of each server, so it is replaced only when the servers in use change.
    const changed = usable.length !== asked.length || usable.some((endpoint, index) => endpoint !== asked[index])
    asked = usable
    if (changed) {
      pinned.forget()
      lane.viaExecution = executionFetch(asked)
    }
    for (const { endpoint, chainId } of wrong) {
      if (reportedWrongChain.has(endpoint)) continue
      reportedWrongChain.add(endpoint)
      console.error(`[verifier] ${wrongChainText(endpoint, chainId, chain)}; it is not used`)
    }
    if (usable.length === 0) {
      noneOfTheChain = true
      throw new Error(wrong.map(({ endpoint, chainId }) => wrongChainText(endpoint, chainId, chain)).join('; '))
    }
  }

  /** The only step allowed to change `state`. Throws on failure; the
   * caller decides what that means (below), rather than this function
   * silently downgrading on every blip. */
  const refreshHead = async (client: Helios): Promise<void> => {
    const head = await client.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }) as { number?: unknown, timestamp?: unknown } | null
    if (typeof head?.number !== 'string' || typeof head.timestamp !== 'string') throw new Error('the light client has no verified block')
    lastHeadReadAt = Date.now()
    consecutiveFailures = 0
    const at = Number(BigInt(head.timestamp)) * 1000
    const lead = heliosClockLead(network)
    const older = olderHead !== undefined && heliosClockHeld(olderHead) ? { olderHeadMinutes: Math.max(1, Math.round((correctedNow(network) - at) / 60_000)) } : {}
    setState({ state: 'synced', block: Number(BigInt(head.number)), at, ...older, ...(lead !== 0 && { clockLeadMs: lead, ...(leadBroad && { clockLeadBroad: true as const }) }) })
    // Wakes a request waiting in `provider.request` the moment a refresh
    // recovers from a downgrade, instead of after its full SYNC_WAIT_MS.
    settle()
  }

  /** Never changes state, on success or failure -- a checkpoint is a bonus
   * the shell persists for next launch, not something a `.eth` load waits
   * on, so its own failure (a slow/flaky finalized-block read, say) must
   * never be why a mount fails. */
  const reportCheckpoint = async (client: Helios): Promise<void> => {
    const root = await client.request({ method: 'helios_getCurrentCheckpoint', params: [] })
    const timestamp = await finalizedTimestamp(client)
    if (typeof root === 'string' && timestamp !== undefined && root !== lastCheckpoint) {
      lastCheckpoint = root
      report({ type: 'checkpoint', root: root.toLowerCase(), timestamp })
    }
  }

  /** Self-scheduling rather than a free-running interval: the next refresh
   * is soon (REFRESH_RETRY_MS) after a FAILED attempt, not stuck on the
   * ordinary REFRESH_MS cadence, so a transient blip clears well within
   * HEAD_GRACE_MS instead of waiting out the full minute. `delayMs` is
   * passed explicitly by whichever branch below just ran, rather than
   * re-derived from `state` -- `state` deliberately stays `synced` for a
   * failure still inside its grace window (below), so reading it back here
   * would wrongly schedule the NEXT retry a full minute out too, defeating
   * the fast-retry this function exists to give. */
  const scheduleRefresh = (client: Helios, delayMs: number): void => {
    if (stopped) return
    const timer = setTimeout(() => {
      if (stopped) return
      recheckClock().then(async () => { await refreshHead(client) }).then(
        () => { scheduleRefresh(client, REFRESH_MS) },
        (error: unknown) => {
          console.error('[verifier] light client refresh failed:', clean(message(error)))
          consecutiveFailures++
          // Still synced, without touching `state`, while the last proven
          // head is within its grace window AND this is the first failure
          // since the last success -- one bad RPC call must not fail every
          // `.eth` mount for up to a minute when the head this process
          // already proved is still fresh enough to answer with, but two in
          // a row (still well inside the grace window) reads as something
          // more than a single blip, and downgrades early rather than
          // waiting out the rest of the window on a client that may have
          // genuinely stopped syncing.
          const insideGrace = lastHeadReadAt !== undefined && Date.now() - lastHeadReadAt <= HEAD_GRACE_MS
          if (!(insideGrace && consecutiveFailures < 2) && state.state === 'synced') {
            // A stall while a lead is lent may be the lead's fault, and a head that looks too old may be a clock that has drifted ahead.
            if (heliosClockLead(network) !== 0 || outOfSync(error) !== undefined) recheckDue = true
            setState({ state: 'syncing', since: Date.now() })
          }
          scheduleRefresh(client, REFRESH_RETRY_MS)
        }
      )
    }, delayMs)
    // The client runs in a page too (the Helios package), where a timer is a number with no unref: it is asked for only where the timer has one.
    timer.unref?.()
    refreshTimer = timer
    // A checkpoint is asked for on the ordinary REFRESH_MS cadence only,
    // never on a fast retry: it is a bonus the shell persists for next
    // launch, not something worth re-asking for every REFRESH_RETRY_MS
    // during an outage, which would otherwise hit the endpoint up to 12x
    // more often than intended for as long as the outage lasts. Its own
    // failure is logged and never delays or cancels the next head refresh.
    if (delayMs === REFRESH_MS) reportCheckpoint(client).catch((error: unknown) => { console.error('[verifier] light client checkpoint read failed:', clean(message(error))) })
  }

  /** Asks the servers this client talks to for the time, and sets the lead to what they said: 0 takes it back. `undefined`, with the lead kept, when they cannot tell. */
  const measureLead = async (servers: readonly string[] = [config.consensusRpc, ...config.executionRpcs]): Promise<number | undefined> => {
    lastMeasuredAt = performance.now()
    let measured: ClockLead | undefined
    try {
      measured = await measureClockLead(servers, fetch)
    } catch {
      measured = undefined
    }
    // The jump check starts from the moment of this measurement, so a clock set between it and the next refresh is seen.
    clockJump()
    if (measured !== undefined) {
      setHeliosClockLead(measured.ms, network)
      leadBroad = measured.broad
      recheckDue = false
      timeKnown = true
    }
    return measured?.ms
  }

  /** Asks the servers again when the lead may be wrong: the system clock was set back (whatever the lead), or set forward or woke up with a lead lent, or a measurement is still due. A measurement that could not be made keeps the lead and is tried again at most once a `REFRESH_MS`: the network may simply be down, as after the computer wakes. */
  const recheckClock = async (): Promise<void> => {
    const jump = clockJump()
    if (jump < 0 || (jump > 0 && heliosClockLead(network) !== 0)) recheckDue = true
    if (jump !== 0) timeKnown = false
    if (recheckDue && performance.now() - lastMeasuredAt >= REFRESH_MS) await measureLead()
  }

  /** The checkpoint an attempt starts from: the one the renewal gave, or the config's when it gave none, failed or gave something that is not a block root. */
  const checkpointForAttempt = async (): Promise<string> => {
    let renewed: string | undefined
    try {
      renewed = await renewal?.()
    } catch {
      renewed = undefined
    }
    if (renewed !== undefined && BLOCK_ROOT_PATTERN.test(renewed)) return renewed
    // The config's root was fetched when the host started; for a chain that ships no checkpoint it may be past its age by now, and a client started from one is not safe.
    if (!chain.checkpointShipped) {
      noOwnCheckpoint = config.ownServers?.consensus === true
      throw new Error(noOwnCheckpoint ? `the consensus server named for ${chain.name} could not give a recent checkpoint` : `no recent ${chain.name} checkpoint could be fetched`)
    }
    return config.checkpoint
  }

  const run = async (attempt: number): Promise<void> => {
    problems.clear()
    noneOfTheChain = false
    noOwnCheckpoint = false
    olderHead?.release()
    setState({ state: 'syncing', since: Date.now() })
    try {
      await dropWrongChain()
      const checkpoint = await checkpointForAttempt()
      if (!stopped) wantTrueTime()
      const client = await makeClient({ executionRpc: names.execution, consensusRpc: names.consensus, checkpoint })
      if (stopped) {
        await client.destroy().catch(() => {})
        return
      }
      helios = client
      await withTimeout(client.waitSynced(), SYNC_TIMEOUT_MS, 'syncing')
      await refreshHead(client)
      scheduleRefresh(client, REFRESH_MS)
    } catch (error) {
      const failed = helios
      helios = undefined
      await failed?.destroy().catch(() => {})
      leaveHeliosClock(trueTime)
      if (stopped) return
      const behind = clockBehind(error)
      const headAgeSeconds = outOfSync(error)
      const ahead = headAgeSeconds !== undefined
      // A lead already lent can be the cause too: one that is too large makes Helios fail with another text.
      const measured = behind || ahead || heliosClockLead(network) !== 0 ? await measureLead() : undefined
      const lent = measured !== undefined && ((behind && measured > 0) || (ahead && measured < 0))
      if (lent) {
        console.error(`[verifier] this computer's clock is about ${String(Math.round(Math.abs(measured) / 1000))} s ${measured > 0 ? 'behind' : 'ahead of'} the servers'; the light client allows for it`)
        // The first try with the clock lent starts at once; one that fails again goes by the ordinary backoff.
        if (!clockRetried) {
          clockRetried = true
          void run(attempt)
          return
        }
      }
      const delay = Math.min(FIRST_RETRY_MS * 2 ** attempt, pace.maxRetryMs ?? MAX_RETRY_MS)
      // Plain words stand in for Helios's text where the clock may be the cause and the servers could not say; where they say it is right, a head too old is a server's.
      const refused = ahead ? olderHead?.refusedMinutes : undefined
      const plain = refused !== undefined ? olderHeadReason(refused) : behind && measured === undefined ? CLOCK_BEHIND_REASON : ahead && measured === undefined ? CLOCK_AHEAD_REASON : ahead && measured === 0 ? serverBehindReason(headAgeSeconds) : undefined
      const trouble = ownTrouble()
      // A certificate refused for its dates is why nothing answered, whatever Helios made of it.
      const wrongDate = dates.dateLooksWrong()
      // With no block there is no age to speak of, so no sentence about an old one stands.
      const said = reach.allCut() ? CUT_SHORT_REASON : noBlockGiven(error) ? NO_BLOCK_REASON : plain
      // Servers signed by nobody trusted are why nothing answered too.
      const untrusted = !wrongDate && dates.signerUntrusted()
      const reason = wrongDate ? wrongDateReason() : untrusted ? UNTRUSTED_REASON : said ?? (trouble === undefined ? clean(message(error)) : `${trouble} (${clean(message(error))})`)
      // Only a failure that is the person's servers' is put on them: a clock, or Orivon's own server, may be why the rest fail.
      const theirs = !wrongDate && !untrusted && plain === undefined && (noneOfTheChain || noOwnCheckpoint || trouble !== undefined || (config.ownServers?.consensus === true && bootstrapFetchFailed(error)))
      const code = wrongDate ? 'wrong-date' as const : untrusted ? 'certificate-refused' as const : noOwnCheckpoint ? 'own-servers' as const : reach.allCut() ? 'cut-short' as const : failureCode(error, measured, noneOfTheChain)
      setState({ state: 'failed', reason, retryAt: Date.now() + delay, ...(bootstrapMissing(error) && { bootstrapMissing: true as const }), ...(theirs && { ownServersFailed: true as const }), code, ...(measured !== undefined && { clockLeadMs: measured }) })
      failedAt = performance.now()
      const timer = setTimeout(() => {
        next = undefined
        void run(attempt + 1)
      }, delay)
      timer.unref?.()
      next = { attempt: attempt + 1, timer }
      settle()
    }
  }
  /** Makes the scheduled attempt now: for a read, when the last one ended more than `RETRY_GAP_MS` ago, and at once when `atOnce`. */
  const retryNow = (atOnce = false): void => {
    if (atOnce) reach.networkBack()
    if (stopped || next === undefined || (!atOnce && performance.now() - failedAt < RETRY_GAP_MS)) return
    const { attempt, timer } = next
    clearTimeout(timer)
    next = undefined
    void run(attempt)
  }
  let begun = false
  const begin = (): void => {
    if (begun || stopped) return
    begun = true
    reach.tryAgain(fetch) // orivon:floating-ok -- it catches its own failure
    void run(0)
  }
  if (pace.startAfterMs <= 0) begin()
  else setTimeout(begin, pace.startAfterMs).unref?.()

  /** Gives the client back: no timer is left, the client is destroyed and its lane is taken from the dispatcher. Afterwards every request is `unavailable` and nothing is reported. */
  const stop = async (): Promise<void> => {
    if (stopped) return
    stopped = true
    clearTimeout(refreshTimer)
    clearTimeout(next?.timer)
    const at = lanes.indexOf(lane)
    if (at >= 0) lanes.splice(at, 1)
    pinned.forget()
    const client = helios
    helios = undefined
    state = { state: 'off' }
    settle()
    await client?.destroy().catch(() => {})
    olderHead?.stop()
    leaveHeliosClock(trueTime)
  }

  return {
    status: () => state,
    stop,
    retryNow,
    // Through the lane's own failover, as a request of Helios's goes: the servers now in use, which a start that finds one on another chain changes.
    serverReads: serverReads(() => lane.viaExecution, names.execution, clean),
    provider: {
      request: async (args) => {
        if (stopped) throw new ResolutionError('unavailable', 'the light client has stopped')
        begin()
        retryNow()
        if ((state.state === 'starting' || state.state === 'syncing') && !reach.allCut()) {
          args.report?.(syncWords(state.state))
          let wake: () => void = () => {}
          const settled = new Promise<void>((resolve) => { wake = resolve })
          waiters.add(wake)
          await withTimeout(settled, pace.syncWaitMs, 'syncing').catch(() => {})
          waiters.delete(wake)
        }
        const client = helios
        const now = state
        if (client === undefined || now.state !== 'synced') throw new ResolutionError('not-synced', reach.allCut() ? CUT_SHORT_REASON : notSyncedReason(now, olderHead?.refusedMinutes))
        if (args.method === SEND_METHOD) return await broadcast.send((args.params as readonly [Hex])[0])
        // One list of logs from the servers, with no check: the host decides what to ask the client from it (`../log-reads.ts`). `viaExecution` is read now, since it is replaced when the servers in use change.
        if (args.method === ASK_LOGS_METHOD) return await askServersForLogs(lane.viaExecution, names.execution, (args.params as readonly [unknown])[0], args.signal)
        // Helios has no case for `eth_feeHistory`: the servers give it, unchecked, as they give the tip that `eth_maxPriorityFeePerGas` hands over.
        if (args.method === ASK_FEE_HISTORY_METHOD) return await askServersForFeeHistory(lane.viaExecution, names.execution, args.params as readonly unknown[], args.signal)
        const watch = troubles.watch()
        try {
          return await client.request(args)
        } catch (error) {
          const named = heliosError(cleaned(error))
          // An answer the client refused may be one kept for it, and kept it would be refused again where another server's would not.
          pinned.forget()
          throw withServerTroubles(named, watch.troubles())
        } finally {
          watch.stop()
        }
      }
    }
  }
}
