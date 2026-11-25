// The uploads the EthFS node is signing and sending: one record per series, kept in memory while the browser runs. The record exists as soon as
// the series is planned and the person is asked for it in the background, so the call that started it answers at once and the sheet has the
// time a sheet has, whatever the planning took. A signed series is sent in the order it was signed, each transaction after the one before was
// mined, because a file is only created once its chunks exist. One series at a time holds a signing address: its nonces follow one another from
// the account's next one, so a second series from the same address would sign the nonces the first still holds. The record is what `uploadStatus`
// answers, with a plain reason for a step that failed, and what a report of the problem reads (the log line). A series the person stopped keeps its
// account for as long as a transaction of it can still mine: one handed to the node, whose answer may be on its way, counts as one sent. The wallet holds the
// nonces of the series in the door a site's own transaction takes its nonce through, and the sender (`../wallet/series-sender.ts`, shared with every other series)
// tells that door how each send ended, so a payment from the account is signed after the sent ones and never at a nonce a transaction of the series may still be mined at.

import { randomUUID } from 'node:crypto'
import { ADDRESS_AWAITS_WORDS } from '../standards/page-words.js'
import { isAddressHeld } from '../standards/standard-router.js'
import { createSeriesRun, MINE_TIMEOUT_MS as DEFAULT_MINE_TIMEOUT_MS } from '../wallet/series-sender.js'
import type { SeriesEnd, SeriesRun, SeriesStepState, SeriesWire } from '../wallet/series-sender.js'
import type { SiteNonces } from '../wallet/site-nonces.js'

export type StepKind = 'chunk' | 'file' | 'manifest'
export type StepState = SeriesStepState
/** `stopping`: the person stopped the series, and a transaction of it can still mine; it ends `cancelled` once that is over. */
export type UploadState = 'awaiting-confirmation' | 'sending' | 'done' | 'failed' | 'cancelled' | 'nothing-to-send' | 'stopping'

export interface UploadStep {
  readonly kind: StepKind
  readonly pointer: string
  hash: string | null
  state: StepState
  error: string | null
}

export interface UploadFile {
  readonly filename: string
  readonly pointer: string
  readonly url: string
  readonly published: 'new' | 'already'
}

export interface UploadProgress {
  readonly id: string
  readonly state: UploadState
  readonly chainId: number
  readonly files: readonly UploadFile[]
  readonly steps: readonly Pick<UploadStep, 'kind' | 'pointer' | 'hash' | 'state' | 'error'>[]
}

/** What the store needs of the process. */
export interface UploadPorts {
  readonly now: () => number
  /** Resolves after `ms`, or early when `signal` fires; it never rejects. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
  readonly log: (line: string) => void
}

/** The three calls a series is sent with; each is the EthFS principal's, on behalf of the site and the tab the upload serves. */
export interface UploadWire extends SeriesWire {
  readonly hasCode: (pointer: string, signal: AbortSignal) => Promise<boolean>
}

export interface UploadStart {
  readonly chainId: number
  /** Whose nonces the series signs, as the node spells the account on this chain: while the series is awaiting confirmation or sending, no other series is let start for it. */
  readonly signer: string
  readonly files: readonly UploadFile[]
  readonly steps: readonly { readonly kind: StepKind, readonly pointer: string }[]
  /** Asks the person once and answers the signed transactions, one for each step, in order. It ends when `signal` fires. */
  readonly sign: (signal: AbortSignal) => Promise<readonly Uint8Array[]>
  readonly wire: UploadWire
}

export interface UploadStoreOptions {
  /** The door the nonces of a series are held in, told how each send ended; the wallet's own when left out. */
  readonly nonces?: SiteNonces
  readonly pollMs?: number
  /** How long one transaction is waited for before the series stops. */
  readonly mineTimeoutMs?: number
}

/** How long one transaction is waited for before the series stops. */
export const MINE_TIMEOUT_MS = DEFAULT_MINE_TIMEOUT_MS
/** Records one site keeps, finished or not. */
export const MAX_KEPT_PER_OWNER = 16
/** A finished record is kept this long for `uploadStatus`. */
const KEPT_MS = 60 * 60_000

interface Job {
  readonly id: string
  readonly owner: string
  readonly signer: string | undefined
  readonly chainId: number
  readonly files: readonly UploadFile[]
  readonly steps: UploadStep[]
  readonly abort: AbortController
  /** The sending of the signed transactions, which holds them and tells the door how each send ended; a record with nothing to send has none. */
  readonly run: SeriesRun<UploadStep> | undefined
  state: Exclude<UploadState, 'stopping'>
  finishedAt: number | undefined
}

/** Why a call to the Ethereum node failed, in words a person can act on; the router has already reduced the node's own words to a code. */
export function plainReason (error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  switch (code) {
    case 'invalid': return 'the Ethereum network refused the transaction; the nonce may be taken already, the fee too low, or the account short of funds'
    case 'timeout': return 'the Ethereum node did not answer in time, so the transaction may or may not have been sent'
    case 'limit': return 'too many calls to the Ethereum node at once'
    case 'denied': return 'this browser may not send the transaction'
    default: return 'no Ethereum node could be reached'
  }
}

/** Whether the wait for the address ended because an earlier request, which only the person or their account ends, held it, as the router's fixed words for the page say. */
const isAwaitingAnswer = (error: unknown): boolean => (error as { message?: unknown }).message === ADDRESS_AWAITS_WORDS

/** Why the series was not signed, in words a person can act on; undefined when the person did not confirm it, which is no fault. */
export function unsignedReason (error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  // A `limit` is also the router's meter, its cap on calls in flight and the wallet's reads of a site: only the wait for the address says an earlier transaction was in the way.
  if (code === 'limit' && isAddressHeld(error)) return isAwaitingAnswer(error) ? 'a request on this account had not ended yet (it was waiting for your answer, or your account was signing it), so the series was not signed: try again once it has ended' : 'an earlier transaction from this account, or a payment, had not gone through yet, so the series was not signed: try again once it is in a block'
  switch (code) {
    case 'denied':
    case 'closed': return undefined
    case 'timeout': return 'the confirmation was not answered in time, so nothing was signed or sent'
    default: return 'the wallet could not sign the series, so nothing was sent'
  }
}

export function createUploadStore (ports: UploadPorts, options: UploadStoreOptions = {}): {
  readonly start: (owner: string, start: UploadStart) => UploadProgress
  readonly finished: (owner: string, chainId: number, files: readonly UploadFile[]) => UploadProgress
  readonly status: (owner: string, id: string) => UploadProgress | undefined
  readonly cancel: (owner: string, id: string) => boolean | undefined
  /** Whether a series for `signer` is awaiting its confirmation, being sent, or has a transaction out that is not yet seen mined (a cancelled series waits for it, up to the mine timeout). */
  readonly holds: (signer: string) => boolean
  /** Whether what holds `signer` is only a series the person stopped, waiting for a transaction of it. */
  readonly stopping: (signer: string) => boolean
  /** Whether what holds `signer` is only a series that failed on a send the node never answered, whose transaction may still mine. */
  readonly unanswered: (signer: string) => boolean
  readonly kept: (owner: string) => number
} {
  const jobs = new Map<string, Job>()
  const mineTimeoutMs = options.mineTimeoutMs ?? MINE_TIMEOUT_MS

  /** Whether a transaction of a series that is not in flight can still mine: one handed to the node, one sent and not seen mined, one whose hand-over was never answered. */
  const outstanding = (job: Job): boolean => job.run?.outstanding() ?? false

  const progressOf = (job: Job): UploadProgress => ({
    id: job.id,
    state: job.state === 'cancelled' && outstanding(job) ? 'stopping' : job.state,
    chainId: job.chainId,
    files: job.files,
    steps: job.steps.map(({ kind, pointer, hash, state, error }) => ({ kind, pointer, hash, state, error }))
  })

  function sweep (): void {
    const time = ports.now()
    for (const [id, job] of jobs) if (job.finishedAt !== undefined && time - job.finishedAt > KEPT_MS) jobs.delete(id)
  }

  const holding = (signer: string): Job[] => [...jobs.values()].filter((job) => job.signer === signer && (inFlight(job) || outstanding(job)))

  const ownedBy = (owner: string): Job[] => [...jobs.values()].filter((job) => job.owner === owner)

  const inFlight = (job: Job): boolean => job.state === 'awaiting-confirmation' || job.state === 'sending'

  function conclude (job: Job, state: Job['state']): void {
    job.state = state
    job.finishedAt = ports.now()
    const sending = job.run?.sending()
    for (const step of job.steps) if (step.state === 'waiting' && step !== sending) step.state = 'skipped'
  }

  function failStep (job: Job, at: number, reason: string): void {
    const step = job.steps[at] as UploadStep
    step.state = 'failed'
    step.error = reason
    ports.log(`ethfs: upload ${job.id.slice(0, 8)} stopped at step ${String(at + 1)} of ${String(job.steps.length)} (${step.kind} ${step.pointer}): ${reason}`)
    conclude(job, 'failed')
  }

  /** The signed series once the person confirmed it; false when it ended instead, with the record concluded. */
  async function signed (job: Job, run: SeriesRun<UploadStep>, start: UploadStart): Promise<boolean> {
    try {
      run.take(await start.sign(job.abort.signal))
      job.abort.signal.throwIfAborted()
      return true
    } catch (error) {
      if (job.abort.signal.aborted) throw error
      const reason = unsignedReason(error)
      if (reason === undefined) {
        ports.log(`ethfs: upload ${job.id.slice(0, 8)} was not confirmed, so nothing was signed or sent`)
        conclude(job, 'cancelled')
      } else {
        failStep(job, 0, reason)
      }
      return false
    }
  }

  /** The words of a step the series stopped on. */
  function failureWords (end: Extract<SeriesEnd, { kind: 'failed' }>): string {
    switch (end.why) {
      case 'refused':
      case 'unanswered': return plainReason(end.error)
      case 'not-mined': return `the transaction was not mined within ${String(Math.round(mineTimeoutMs / 60_000))} minutes; it may still be, and the files after it were not sent`
      case 'reverted': return 'the transaction was mined and reverted'
      case 'no-status': return 'the transaction was mined with no status'
      // A site's series ends these ways; an upload has no guards and no hook that holds a step back.
      case 'held-back':
      case 'replaced':
      case 'network-changed':
      case 'revoked':
      case 'check-failed':
      case 'check-unreadable': return end.reason ?? 'the series was stopped before this step'
    }
  }

  /** The send of a step failed after the person stopped the series: the account is free unless the node may have the transaction all the same, which only a timeout leaves open. */
  function stoppedDuringSend (job: Job, during: { readonly at: number, readonly error: unknown, readonly unanswered: boolean }): void {
    const where = `ethfs: upload ${job.id.slice(0, 8)} was stopped while step ${String(during.at + 1)} of ${String(job.steps.length)} was being sent, and the node`
    if (!during.unanswered) {
      ports.log(`${where} refused it: ${plainReason(during.error)}`)
      return
    }
    const step = job.steps[during.at] as UploadStep
    step.error = plainReason(during.error)
    ports.log(`${where} did not answer: ${step.error}`)
  }

  /** The sender has set each step's state; the words and the conclusion of the record are this module's. */
  function ended (job: Job, end: SeriesEnd): void {
    if (end.kind === 'done') conclude(job, 'done')
    else if (end.kind === 'failed') failStep(job, end.at, failureWords(end))
    else if (end.during !== undefined) stoppedDuringSend(job, end.during)
  }

  async function sendAll (job: Job, run: SeriesRun<UploadStep>, start: UploadStart): Promise<void> {
    try {
      if (!await signed(job, run, start)) return
      job.state = 'sending'
      ended(job, await run.send())
    } catch (error) {
      if (job.finishedAt !== undefined) return
      if (!job.abort.signal.aborted) {
        ports.log(`ethfs: upload ${job.id.slice(0, 8)} stopped by an error in this browser: ${error instanceof Error ? error.message : String(error)}`)
        conclude(job, 'failed')
        return
      }
      conclude(job, 'cancelled')
    } finally {
      run.release()
    }
  }

  return {
    start (owner, start) {
      sweep()
      const steps: UploadStep[] = start.steps.map((step) => ({ kind: step.kind, pointer: step.pointer, hash: null, state: 'waiting', error: null }))
      const abort = new AbortController()
      const run = createSeriesRun(ports, options, {
        steps,
        // The door spells the address after the chain and a colon in the signer.
        address: start.signer.slice(start.signer.indexOf(':') + 1),
        signal: abort.signal,
        wire: start.wire,
        hooks: {
          // A data contract another transaction deployed in the meantime reverts this one, and the chunk is there all the same.
          afterReceipt: async (at, _receipt, signal) => {
            const step = steps[at] as UploadStep
            return step.kind === 'chunk' && await start.wire.hasCode(step.pointer, signal).catch(() => false)
          }
        }
      })
      const job: Job = { id: randomUUID(), owner, signer: start.signer, chainId: start.chainId, files: start.files, steps, abort, run, state: 'awaiting-confirmation', finishedAt: undefined }
      jobs.set(job.id, job)
      sendAll(job, run, start).catch((error: unknown) => { console.error('[ethfs] an upload task failed after its own handling:', error) })
      return progressOf(job)
    },
    finished (owner, chainId, files) {
      sweep()
      const job: Job = { id: randomUUID(), owner, signer: undefined, chainId, files, steps: [], abort: new AbortController(), run: undefined, state: 'nothing-to-send', finishedAt: ports.now() }
      jobs.set(job.id, job)
      return progressOf(job)
    },
    status: (owner, id) => {
      sweep()
      const job = jobs.get(id)
      return job === undefined || job.owner !== owner ? undefined : progressOf(job)
    },
    cancel: (owner, id) => {
      const job = jobs.get(id)
      if (job === undefined || job.owner !== owner) return undefined
      if (!inFlight(job)) return false
      // A transaction handed to the node or already sent is waited for to the end: the abort would cut that wait and free the account while the transaction may mine.
      const pending = job.run?.pending() ?? false
      conclude(job, 'cancelled')
      if (pending) job.run?.stop()
      else job.abort.abort()
      return true
    },
    holds: (signer) => holding(signer).length > 0,
    stopping: (signer) => {
      const held = holding(signer)
      return held.length > 0 && held.every((job) => job.run?.stopped() === true && !inFlight(job))
    },
    unanswered: (signer) => {
      const held = holding(signer)
      return held.length > 0 && held.every((job) => !inFlight(job))
    },
    kept: (owner) => {
      sweep()
      return ownedBy(owner).length
    }
  }
}
