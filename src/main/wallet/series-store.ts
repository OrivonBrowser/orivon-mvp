// The records of the series a site asked for and the person confirmed: one per series, kept in memory while the browser runs. The record exists once every transaction is
// signed and answers `seriesStatus` for its owner alone (the caller and the site it works for). The sender (`series-sender.ts`) sends the transactions in the order signed,
// each only while its conditions hold, its network is the one confirmed and the site still holds the grant, and the record turns each end into the state and the sentence a
// site and a person read. A series goes on when its tab closes. The person's Stop and a quit end it, and nothing is ever written to disk: a restart forgets every record and
// sends nothing more. A line for a report of a problem is written at the start, for each step that did not mine, and at the end; it never holds an address, an amount, data,
// a hash or a word of the site. Durable: it imports no Electron.
import { randomUUID } from 'node:crypto'
import { fail } from '../../broker/errors.js'
import type { ReadNetwork } from './crypto-client.js'
import type { SeriesNet } from './net-reads.js'
import type { SeriesCheck, SeriesRead } from './series-checks.js'
import { createSeriesRun, MINE_TIMEOUT_MS } from './series-sender.js'
import type { SendStep, SeriesEnd, SeriesGuards, SeriesHooks, SeriesReceipt, SeriesRun, SeriesSenderOptions, SeriesStepReason, SeriesStepState, SeriesWire } from './series-sender.js'

/** `stopping`: the series was stopped and a transaction of it can still be mined; it ends `cancelled` once that is over. */
export type SeriesState = 'sending' | 'done' | 'failed' | 'cancelled' | 'stopping'

/** What a site reads of one step. It carries no signed byte and no field a signed transaction could be put in. */
export interface SeriesStepProgress {
  readonly state: SeriesStepState
  readonly hash: string | null
  readonly block: number | null
  /** Gas used times the price paid, in hex wei. */
  readonly cost: string | null
  readonly reason: SeriesStepReason | null
  readonly check: number | null
  readonly error: string | null
}

export interface SeriesProgress {
  readonly id: string
  readonly state: SeriesState
  readonly chainId: number
  readonly steps: readonly SeriesStepProgress[]
}

export interface SeriesPorts {
  readonly now: () => number
  /** Resolves after `ms`, or early when `signal` fires; it never rejects. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
  /** Where a line for a report goes. */
  readonly log: (line: string) => void
}

/** What the wallet popover reads of a series, which it may read whoever asked for it. It carries the site by the principal the series works for and no word the site wrote. */
export interface SeriesOverview {
  readonly id: string
  /** The principal the series works for: the site, or the integration that started the chain. */
  readonly site: string
  readonly progress: SeriesProgress
  /** Who stopped it, when a stop ended it. */
  readonly stoppedBy: 'the site' | 'the person' | undefined
  /** What the Crypto called the network and the coin of its fees when the series was asked for. */
  readonly network?: ReadNetwork
  /** How long a transaction is waited for a block, in minutes, for the row of a step that was not in one in time. */
  readonly mineMinutes: number
}

/** Everything a signed series is started with. */
export interface SeriesStart {
  readonly chainId: number
  /** The principal the series works for, which the wallet popover names it by. */
  readonly site: string
  /** What the Crypto called the network and the coin of its fees when it read the series; absent when it said neither. */
  readonly network?: ReadNetwork
  /** The address every transaction is sent from. */
  readonly signer: string
  /** The nonce each transaction was signed at, in order. */
  readonly nonces: readonly number[]
  /** The signed transactions, in order: the record holds them until the series ends. */
  readonly bytes: readonly Uint8Array[]
  /** The conditions of each step, in order. Given with `read` and `granted`, or with neither: a plan of storage holds the grant alone, the person having confirmed all of it. */
  readonly checks?: readonly (readonly SeriesCheck[])[]
  readonly wire: SeriesWire
  readonly read?: SeriesRead
  /** Whether the site still holds the grant the series was confirmed under. Given alone, it is the only guard the run has: a plan of storage stops at the step it finds the grant gone, and reads nothing else. */
  readonly granted?: (signal: AbortSignal) => Promise<boolean>
  /** Asked when a step was mined and reverted (status 0): `true` takes the step as mined all the same, which the series then goes on from. */
  readonly afterReceipt?: SeriesHooks['afterReceipt']
  /** Told once, when the series is over or was never started, so that what was held for it (a listener on the grant) goes. */
  readonly release?: () => void
}

export type SeriesStoreOptions = Pick<SeriesSenderOptions, 'nonces' | 'pollMs' | 'mineTimeoutMs'>

/** Records one owner keeps, finished or not. */
export const MAX_KEPT_PER_OWNER = 16
/** A finished record is kept this long for `seriesStatus`. */
const KEPT_MS = 60 * 60_000

interface Step extends SendStep {
  error: string | null
}

interface Job {
  readonly id: string
  readonly owner: string
  readonly site: string
  readonly signer: string
  readonly chainId: number
  readonly network: ReadNetwork | undefined
  readonly steps: Step[]
  readonly abort: AbortController
  readonly run: SeriesRun<Step>
  state: Exclude<SeriesState, 'stopping'>
  finishedAt: number | undefined
  stoppedBy: 'the site' | 'the person' | undefined
  /** The lines of this series' end are written once, whichever way it ended. */
  reported: boolean
  readonly release: (() => void) | undefined
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** The receipt a node answers, as the sender reads it; a field it cannot read is left out, and a null answer means the transaction is not in a block. */
export function receiptOf (answer: unknown): SeriesReceipt | null {
  if (answer === null) return null
  if (typeof answer !== 'object') {
    console.warn('[wallet] a series read a receipt that is not a record')
    throw fail('unavailable', 'no provider can answer this call now')
  }
  const { status, blockNumber, gasUsed, effectiveGasPrice } = answer as { status?: unknown, blockNumber?: unknown, gasUsed?: unknown, effectiveGasPrice?: unknown }
  return {
    status: status === 0 || status === 1 ? status : null,
    ...(isCount(blockNumber) ? { blockNumber } : {}),
    ...(isCount(gasUsed) ? { gasUsed } : {}),
    ...(typeof effectiveGasPrice === 'string' ? { effectiveGasPrice } : {})
  }
}

/** The two calls a series is sent with, over the wallet's own reads and send for it. */
export const seriesWireOver = (net: SeriesNet): SeriesWire => ({
  send: net.send,
  receipt: async (hash, signal) => receiptOf(await net.read('getTransactionReceipt', [hash], signal))
})

/** Why a send the node did not take failed, in words a person can act on; the router has already reduced the node's own words to a code. */
function sendWords (error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  switch (code) {
    case 'invalid': return 'the Ethereum network refused the transaction: the fee may be too low, the nonce already used, or the account short of funds'
    case 'timeout': return 'the Ethereum node did not answer in time, so the transaction may or may not have been sent'
    case 'limit': return 'too many calls to the Ethereum node at once'
    case 'denied': return 'this browser may not send the transaction'
    default: return 'no Ethereum node could be reached'
  }
}

export interface SeriesStore {
  /** Starts sending a signed series for `owner` and answers its record. Throws `limit` when the owner keeps too many; the bytes are let go whenever it throws. */
  readonly start: (owner: string, start: SeriesStart) => SeriesProgress
  readonly status: (owner: string, id: string) => SeriesProgress | undefined
  /** The site stops its own series; false when the id is not its, or nothing was left to stop. */
  readonly cancel: (owner: string, id: string) => boolean
  /** The person stops a series, whoever asked for it; false when nothing was left to stop. */
  readonly stop: (id: string) => boolean
  /** Every series kept, oldest first, for the wallet popover: whoever asked for it. */
  readonly list: () => readonly SeriesOverview[]
  /** Calls `listener` after a series starts, one of its steps moves, or it ends or is stopped, once for the moves of one turn together. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
  /** The browser is quitting: every series that is going on ends and nothing more is sent. */
  readonly stopAll: () => void
  /** Whether a series sends from `signer` now: it is going on, or a transaction of it can still be mined. */
  readonly holds: (signer: string) => boolean
  /**
   * Takes `signer` for a plan or series that is being asked for, from before its sheet to the moment it starts sending (then `holds` answers for it) or ends with no start: the
   * answer is the release, or `undefined` when another call has the address already. The check and the take are one synchronous step, so two calls started together never both
   * reach a sheet. The release is safe to call twice.
   */
  readonly reserve: (signer: string) => (() => void) | undefined
  readonly kept: (owner: string) => number
}

export function createSeriesStore (ports: SeriesPorts, options: SeriesStoreOptions = {}): SeriesStore {
  const jobs = new Map<string, Job>()
  /** The addresses a call is asking the person about, each with the token of the call that took it. */
  const reserved = new Map<string, object>()
  const listeners = new Set<() => void>()
  let told = false
  /** Tells every listener once, after the turn that moved things has finished writing them: a step is read with its reason, which the sender writes just after its state. */
  function moved (): void {
    if (told) return
    told = true
    queueMicrotask(() => {
      told = false
      for (const listener of [...listeners]) {
        try { listener() } catch (error) { console.warn(`[wallet] a series listener failed: ${String(error)}`) }
      }
    })
  }
  /** A step that says when its state moves, since the sender writes the state in place. */
  function newStep (): Step {
    let state: SeriesStepState = 'waiting'
    return { hash: null, error: null, get state () { return state }, set state (next) { state = next; moved() } }
  }
  const mineMinutes = Math.max(1, Math.round((options.mineTimeoutMs ?? MINE_TIMEOUT_MS) / 60_000))
  const name = (job: Job): string => `[wallet] series ${job.id.slice(0, 8)}`

  const inFlight = (job: Job): boolean => job.state === 'sending'
  const outstanding = (job: Job): boolean => job.run.outstanding()

  const progressOf = (job: Job): SeriesProgress => ({
    id: job.id,
    state: job.state === 'cancelled' && outstanding(job) ? 'stopping' : job.state,
    chainId: job.chainId,
    steps: job.steps.map((step) => ({ state: step.state, hash: step.hash, block: step.block ?? null, cost: step.cost ?? null, reason: step.reason ?? null, check: step.check ?? null, error: step.error }))
  })

  function sweep (): void {
    const time = ports.now()
    for (const [id, job] of jobs) if (job.finishedAt !== undefined && time - job.finishedAt > KEPT_MS) jobs.delete(id)
  }

  const ownedBy = (owner: string): Job[] => [...jobs.values()].filter((job) => job.owner === owner)

  /** How far a series got: the number of the first step that did not mine, from 1. */
  const reached = (job: Job): number => Math.min(job.steps.length, job.steps.findIndex((step) => step.state !== 'mined') + 1 || job.steps.length)

  function conclude (job: Job, state: Job['state']): void {
    job.state = state
    job.finishedAt = ports.now()
    moved()
    const sending = job.run.sending()
    for (const step of job.steps) if (step.state === 'waiting' && step !== sending) step.state = 'skipped'
  }

  /** The words of the step a series ended on. */
  function wordsOf (end: Extract<SeriesEnd, { kind: 'failed' }>): string {
    switch (end.why) {
      case 'refused':
      case 'unanswered': return sendWords(end.error)
      case 'not-mined': return `the transaction was not in a block within ${String(mineMinutes)} minutes; it may still be mined, and nothing after it was sent`
      case 'reverted': return 'the transaction was mined and reverted'
      case 'no-status': return 'the transaction was mined with no status'
      case 'replaced': return 'another transaction from your address took this one\'s place'
      case 'network-changed': return 'your Ethereum network changed, so nothing more was sent; a transaction already out may still be mined'
      case 'check-failed': return 'a condition the site set no longer held, so this step was not sent'
      case 'check-unreadable': return 'your Ethereum node did not answer the check of a condition, so this step was not sent'
      case 'revoked': return 'you removed the site\'s permission, so this step was not sent'
      case 'held-back': return 'the series was stopped before this step'
    }
  }

  /** The lines of a series that is over: one for each step that did not mine, then its end. A series a quit ended wrote its one line at the quit. */
  function report (job: Job): void {
    if (job.reported) return
    job.reported = true
    const total = job.steps.length
    for (const [at, step] of job.steps.entries()) {
      if (step.state === 'mined') continue
      ports.log(`${name(job)} step ${String(at + 1)} of ${String(total)} ${step.state}${step.reason === undefined || step.reason === null ? '' : ` (${step.reason})`}`)
    }
    const by = job.stoppedBy === undefined ? '' : ` by ${job.stoppedBy}`
    ports.log(`${name(job)} ended ${job.state}${by}: ${String(job.steps.filter((step) => step.state === 'mined').length)} of ${String(total)} mined`)
  }

  function ended (job: Job, end: SeriesEnd): void {
    if (end.kind === 'done') {
      conclude(job, 'done')
    } else if (end.kind === 'failed') {
      const step = job.steps[end.at] as Step
      step.error = wordsOf(end)
      conclude(job, end.why === 'revoked' ? 'cancelled' : 'failed')
    } else if (end.during !== undefined) {
      // Stopped while this step's send was out: the node may have the transaction all the same, which only a send that was not answered leaves open.
      const step = job.steps[end.during.at] as Step
      if (end.during.unanswered) step.error = sendWords(end.during.error)
    }
  }

  async function sendAll (job: Job): Promise<void> {
    try {
      ended(job, await job.run.send())
    } catch (error) {
      if (job.finishedAt !== undefined) return
      if (!job.abort.signal.aborted) {
        const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
        ports.log(`${name(job)} stopped by an error in this browser (${typeof code === 'string' ? code : error instanceof Error ? error.name : 'unknown'})`)
        conclude(job, 'failed')
        return
      }
      conclude(job, 'cancelled')
    } finally {
      job.run.release()
      job.release?.()
      report(job)
    }
  }

  /** Stops a series that is going on: what is out is waited for, and nothing more is sent. */
  function stopJob (job: Job, by: NonNullable<Job['stoppedBy']>): boolean {
    if (!inFlight(job)) return false
    // A transaction handed to the node or already sent is waited for to the end: the abort would cut that wait and free the account while the transaction may mine.
    const pending = job.run.pending()
    job.stoppedBy = by
    conclude(job, 'cancelled')
    if (pending) job.run.stop()
    else job.abort.abort()
    return true
  }

  return {
    start (owner, start) {
      sweep()
      const count = start.bytes.length
      const steps: Step[] = Array.from({ length: count }, newStep)
      const abort = new AbortController()
      const { checks, read, granted } = start
      // `granted` alone is a storage plan's; `checks` or `read` without the rest of a series' guards is refused.
      const guarded = checks !== undefined || read !== undefined
      const guards: SeriesGuards | undefined = checks === undefined || read === undefined || granted === undefined ? undefined : { chainId: start.chainId, signer: start.signer, nonces: start.nonces, checks, read, granted }
      const guarding = guards !== undefined ? { guards } : granted !== undefined ? { granted } : {}
      const run = createSeriesRun(ports, options, {
        steps,
        address: start.signer.toLowerCase(),
        signal: abort.signal,
        wire: start.wire,
        ...guarding,
        ...(start.afterReceipt === undefined ? {} : { hooks: { afterReceipt: start.afterReceipt } })
      })
      // The bytes are the run's from here, so that whatever ends the start lets every one go, and the places they hold go with them.
      run.take(start.bytes)
      try {
        // A series has every guard or none, the grant alone excepted: `checks` or `read` given without the rest would run with the rest missing.
        if (guarded && (checks === undefined || read === undefined || granted === undefined)) throw new Error('a series has all of its guards or none')
        if (count === 0 || start.nonces.length !== count || (checks !== undefined && checks.length !== count)) throw new Error('the series was signed with other numbers than it was asked for')
        if (ownedBy(owner).length >= MAX_KEPT_PER_OWNER) throw fail('limit', `${String(MAX_KEPT_PER_OWNER)} series are kept for this site already; they are forgotten an hour after they end`)
      } catch (error) {
        run.release()
        start.release?.()
        throw error
      }
      const job: Job = { id: randomUUID(), owner, site: start.site, signer: start.signer.toLowerCase(), chainId: start.chainId, network: start.network, steps, abort, run, state: 'sending', finishedAt: undefined, stoppedBy: undefined, reported: false, release: start.release }
      jobs.set(job.id, job)
      moved()
      ports.log(`${name(job)} started: ${String(count)} transaction${count === 1 ? '' : 's'}`)
      sendAll(job).catch((error: unknown) => { console.error('[wallet] a series task failed after its own handling:', error) })
      return progressOf(job)
    },
    status: (owner, id) => {
      sweep()
      const job = jobs.get(id)
      return job === undefined || job.owner !== owner ? undefined : progressOf(job)
    },
    cancel: (owner, id) => {
      const job = jobs.get(id)
      return job !== undefined && job.owner === owner && stopJob(job, 'the site')
    },
    stop: (id) => {
      const job = jobs.get(id)
      return job !== undefined && stopJob(job, 'the person')
    },
    list: () => {
      sweep()
      return [...jobs.values()].map((job): SeriesOverview => ({ id: job.id, site: job.site, progress: progressOf(job), stoppedBy: job.stoppedBy, mineMinutes, ...(job.network === undefined ? {} : { network: job.network }) }))
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    stopAll: () => {
      for (const job of jobs.values()) {
        if (!inFlight(job)) continue
        job.reported = true
        ports.log(`${name(job)} stopped because the browser is quitting, at step ${String(reached(job))} of ${String(job.steps.length)}; nothing more is sent`)
        conclude(job, 'cancelled')
        job.abort.abort()
      }
    },
    holds: (signer) => [...jobs.values()].some((job) => job.signer === signer.toLowerCase() && (inFlight(job) || outstanding(job))),
    reserve: (signer) => {
      const address = signer.toLowerCase()
      if (reserved.has(address)) return undefined
      const token = {}
      reserved.set(address, token)
      return () => { if (reserved.get(address) === token) reserved.delete(address) }
    },
    kept: (owner) => {
      sweep()
      return ownedBy(owner).length
    }
  }
}
