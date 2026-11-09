// The uploads the EthFS node is signing and sending: one record per series, kept in memory while the browser runs. The record exists as soon as
// the series is planned and the person is asked for it in the background, so the call that started it answers at once and the sheet has the
// time a sheet has, whatever the planning took. A signed series is sent in the order it was signed, each transaction after the one before was
// mined, because a file is only created once its chunks exist. One series at a time holds a signing address: its nonces follow one another from
// the account's next one, so a second series from the same address would sign the nonces the first still holds. The record is what `uploadStatus`
// answers, with a plain reason for a step that failed, and what a report of the problem reads (the log line). A series the person stopped keeps its
// account for as long as a transaction of it can still mine: one handed to the node, whose answer may be on its way, counts as one sent. The wallet holds the
// nonces of the series in the door a site's own transaction takes its nonce through, and the record tells that door how each send ended (and that a transaction
// it never sends was not), so a payment from the account is signed after the sent ones and never at a nonce a transaction of the series may still be mined at.

import { randomUUID } from 'node:crypto'
import { isAddressHeld } from '../standards/standard-router.js'
import { sendOutcomeOf, siteNonces } from '../wallet/site-nonces.js'
import type { SendOutcome, SiteNonces } from '../wallet/site-nonces.js'

export type StepKind = 'chunk' | 'file' | 'manifest'
export type StepState = 'waiting' | 'sent' | 'mined' | 'failed' | 'skipped'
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
export interface UploadWire {
  readonly send: (raw: Uint8Array, signal: AbortSignal) => Promise<string>
  /** `null` while the transaction is not mined. */
  readonly receipt: (hash: string, signal: AbortSignal) => Promise<{ readonly status: number | null } | null>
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

const POLL_MS = 2_000
/** How long one transaction is waited for before the series stops. */
export const MINE_TIMEOUT_MS = 15 * 60_000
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
  /** Set by a cancel that left a transaction to be waited for: no further transaction is sent. */
  stopped: boolean
  /** The step whose transaction is being handed to the node: the node may have it already, whether or not its answer ever arrives. */
  sending: UploadStep | undefined
  /** Until when the account is held for a transaction the node was handed and never answered for, after the series was stopped. */
  holdUntil: number | undefined
  /** The signed transactions of the series, once the wallet answered; the door holds a nonce for each until its send is told. */
  bytes: readonly Uint8Array[]
  /** The steps whose send the door was told about. */
  readonly told: Set<number>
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

/** Why the series was not signed, in words a person can act on; undefined when the person did not confirm it, which is no fault. */
export function unsignedReason (error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  // A `limit` is also the router's meter, its cap on calls in flight and the wallet's reads of a site: only the wait for the address says an earlier transaction was in the way.
  if (code === 'limit' && isAddressHeld(error)) return 'an earlier transaction from this account, or a payment, had not gone through yet, so the series was not signed: try again once it is in a block'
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
  const pollMs = options.pollMs ?? POLL_MS
  const mineTimeoutMs = options.mineTimeoutMs ?? MINE_TIMEOUT_MS
  const door = options.nonces ?? siteNonces

  /** Whether a transaction of a series that is not in flight can still mine: one handed to the node, one sent and not seen mined, one whose hand-over was never answered. */
  const outstanding = (job: Job): boolean => job.sending !== undefined || job.steps.some((step) => step.state === 'sent') || (job.holdUntil !== undefined && ports.now() < job.holdUntil)

  const progressOf = (job: Job): UploadProgress => ({
    id: job.id,
    state: job.state === 'cancelled' && outstanding(job) ? 'stopping' : job.state,
    chainId: job.chainId,
    files: job.files,
    steps: job.steps.map(({ kind, pointer, hash, state, error }) => ({ kind, pointer, hash, state, error }))
  })

  /** Tells the door how the send of the step `at` ended, once: the address is the signer's, spelled after the chain and a colon. */
  function tell (job: Job, at: number, outcome: SendOutcome): void {
    const bytes = job.bytes[at]
    if (bytes === undefined || job.told.has(at) || job.signer === undefined) return
    job.told.add(at)
    door.sent(job.signer.slice(job.signer.indexOf(':') + 1), bytes, outcome)
  }

  /** Tells the door that every transaction whose send it was not told about was not sent: the series is over, and the nonces it holds for them go. */
  function tellRest (job: Job): void {
    for (let at = 0; at < job.bytes.length; at += 1) tell(job, at, 'not-sent')
  }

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
    for (const step of job.steps) if (step.state === 'waiting' && step !== job.sending) step.state = 'skipped'
  }

  function failStep (job: Job, at: number, reason: string): void {
    const step = job.steps[at] as UploadStep
    step.state = 'failed'
    step.error = reason
    ports.log(`ethfs: upload ${job.id.slice(0, 8)} stopped at step ${String(at + 1)} of ${String(job.steps.length)} (${step.kind} ${step.pointer}): ${reason}`)
    conclude(job, 'failed')
  }

  /** The receipt of `hash`, polled until it is mined or the wait is over; a read that fails is tried again, since the transaction is on its way regardless. */
  async function mined (job: Job, wire: UploadWire, hash: string): Promise<{ readonly status: number | null } | 'timeout'> {
    const until = ports.now() + mineTimeoutMs
    for (;;) {
      job.abort.signal.throwIfAborted()
      try {
        const receipt = await wire.receipt(hash, job.abort.signal)
        if (receipt !== null) return receipt
      } catch (error) {
        if (job.abort.signal.aborted) throw error
      }
      if (ports.now() >= until) return 'timeout'
      await ports.sleep(pollMs, job.abort.signal)
    }
  }

  /** The signed series once the person confirmed it; undefined when it ended instead, with the record concluded. */
  async function signed (job: Job, start: UploadStart): Promise<readonly Uint8Array[] | undefined> {
    try {
      const raw = await start.sign(job.abort.signal)
      job.bytes = raw
      job.abort.signal.throwIfAborted()
      if (raw.length !== job.steps.length) throw new Error('the wallet signed another number of transactions than were planned')
      return raw
    } catch (error) {
      if (job.abort.signal.aborted) throw error
      const reason = unsignedReason(error)
      if (reason === undefined) {
        ports.log(`ethfs: upload ${job.id.slice(0, 8)} was not confirmed, so nothing was signed or sent`)
        conclude(job, 'cancelled')
      } else {
        failStep(job, 0, reason)
      }
      return undefined
    }
  }

  /** The send of a step failed after the person stopped the series: the account is free unless the node may have the transaction all the same, which only a timeout leaves open. */
  function unansweredWhileStopped (job: Job, step: UploadStep, at: number, error: unknown): void {
    const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
    if (code !== 'timeout') {
      step.state = 'skipped'
      ports.log(`ethfs: upload ${job.id.slice(0, 8)} was stopped while step ${String(at + 1)} of ${String(job.steps.length)} was being sent, and the node refused it: ${plainReason(error)}`)
      return
    }
    step.state = 'failed'
    step.error = plainReason(error)
    job.holdUntil = ports.now() + mineTimeoutMs
    ports.log(`ethfs: upload ${job.id.slice(0, 8)} was stopped while step ${String(at + 1)} of ${String(job.steps.length)} was being sent, and the node did not answer: ${step.error}`)
  }

  async function run (job: Job, start: UploadStart): Promise<void> {
    const { wire } = start
    try {
      const raw = await signed(job, start)
      if (raw === undefined) return
      job.state = 'sending'
      for (const [at, step] of job.steps.entries()) {
        job.abort.signal.throwIfAborted()
        // A stopped series sends nothing more, also when the cancel came between a receipt and the next send (a reverted chunk is looked up first).
        if (job.stopped) return
        let hash: string
        job.sending = step
        try {
          hash = await wire.send(raw[at] as Uint8Array, job.abort.signal)
        } catch (error) {
          tell(job, at, sendOutcomeOf(error))
          if (job.stopped) {
            unansweredWhileStopped(job, step, at, error)
            return
          }
          if (job.abort.signal.aborted) throw error
          // A send that timed out may be in the node's pool all the same, so the account stays held for as long as it can mine.
          if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'timeout') job.holdUntil = ports.now() + mineTimeoutMs
          failStep(job, at, plainReason(error))
          return
        } finally {
          job.sending = undefined
        }
        tell(job, at, 'sent')
        step.hash = hash
        step.state = 'sent'
        const receipt = await mined(job, wire, hash)
        if (job.stopped) {
          // Cancelled while this transaction was out: it is waited for so the account stays held until it is mined, and nothing after it is sent.
          step.state = receipt === 'timeout' ? 'failed' : receipt.status === 1 ? 'mined' : 'failed'
          return
        }
        if (receipt === 'timeout') {
          failStep(job, at, `the transaction was not mined within ${String(Math.round(mineTimeoutMs / 60_000))} minutes; it may still be, and the files after it were not sent`)
          return
        }
        if (receipt.status === 1) {
          step.state = 'mined'
          continue
        }
        // A data contract another transaction deployed in the meantime reverts this one, and the chunk is there all the same.
        if (step.kind === 'chunk' && receipt.status === 0 && await wire.hasCode(step.pointer, job.abort.signal).catch(() => false)) {
          step.state = 'mined'
          continue
        }
        failStep(job, at, receipt.status === 0 ? 'the transaction was mined and reverted' : 'the transaction was mined with no status')
        return
      }
      conclude(job, 'done')
    } catch (error) {
      if (job.finishedAt !== undefined) return
      if (!job.abort.signal.aborted) {
        ports.log(`ethfs: upload ${job.id.slice(0, 8)} stopped by an error in this browser: ${error instanceof Error ? error.message : String(error)}`)
        conclude(job, 'failed')
        return
      }
      conclude(job, 'cancelled')
    } finally {
      tellRest(job)
      // The record is kept for an hour, and a series carries up to 17 MB of signed bytes that nothing reads now.
      job.bytes = []
    }
  }

  return {
    start (owner, start) {
      sweep()
      const job: Job = {
        id: randomUUID(),
        owner,
        signer: start.signer,
        chainId: start.chainId,
        files: start.files,
        steps: start.steps.map((step) => ({ kind: step.kind, pointer: step.pointer, hash: null, state: 'waiting', error: null })),
        abort: new AbortController(),
        stopped: false,
        sending: undefined,
        holdUntil: undefined,
        bytes: [],
        told: new Set(),
        state: 'awaiting-confirmation',
        finishedAt: undefined
      }
      jobs.set(job.id, job)
      run(job, start).catch((error: unknown) => { console.error('[ethfs] an upload task failed after its own handling:', error) })
      return progressOf(job)
    },
    finished (owner, chainId, files) {
      sweep()
      const job: Job = { id: randomUUID(), owner, signer: undefined, chainId, files, steps: [], abort: new AbortController(), stopped: false, sending: undefined, holdUntil: undefined, bytes: [], told: new Set(), state: 'nothing-to-send', finishedAt: ports.now() }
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
      const pending = job.sending !== undefined || job.steps.some((step) => step.state === 'sent')
      conclude(job, 'cancelled')
      if (pending) job.stopped = true
      else job.abort.abort()
      return true
    },
    holds: (signer) => holding(signer).length > 0,
    stopping: (signer) => {
      const held = holding(signer)
      return held.length > 0 && held.every((job) => job.stopped && !inFlight(job))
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
