// The one sender of a signed series of Ethereum transactions, shared by every record that sends one (the EthFS uploads, a site's series). The transactions go in the
// order they were signed, each only after the receipt of the one before shows status 1, and none is ever handed to the node twice. The sender tells the nonce door how every
// send ended (and that a transaction it never sent was not sent), so a payment from the account signs after the sent ones and never at a nonce a transaction of the series
// may still be mined at, and it drops the signed bytes when the run ends. It words nothing: a record turns the end it answers into its own states and sentences.
// Durable: it imports no Electron.

import { sendOutcomeOf, siteNonces } from './site-nonces.js'
import type { SendOutcome, SiteNonces } from './site-nonces.js'

export type SeriesStepState = 'waiting' | 'sent' | 'mined' | 'failed' | 'skipped'

/** What the sender writes of a step; a record's own step carries more, and the sender never reads or writes the rest. */
export interface SendStep {
  hash: string | null
  state: SeriesStepState
}

/** The two calls a series is sent with. `receipt` answers `null` while the transaction is not mined. */
export interface SeriesWire {
  readonly send: (raw: Uint8Array, signal: AbortSignal) => Promise<string>
  readonly receipt: (hash: string, signal: AbortSignal) => Promise<{ readonly status: number | null } | null>
}

/** What a record may add to the loop; both are optional, and a hook that throws ends the run as an error in this browser. */
export interface SeriesHooks {
  /** Asked before the step `at` is sent: an answer is the reason to stop there, and nothing more is sent. */
  readonly beforeSend?: (at: number, signal: AbortSignal) => Promise<string | undefined>
  /** Asked when the transaction of the step `at` was mined and reverted (status 0): `true` takes the step as mined all the same, which the series then goes on from. */
  readonly afterReceipt?: (at: number, receipt: { readonly status: number | null }, signal: AbortSignal) => Promise<boolean>
}

export interface SeriesSenderPorts {
  readonly now: () => number
  /** Resolves after `ms`, or early when `signal` fires; it never rejects. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
}

export interface SeriesSenderOptions {
  /** The door the nonces are held in, told how each send ended; the wallet's own when left out. */
  readonly nonces?: SiteNonces
  readonly pollMs?: number
  /** How long one transaction is waited for before the series stops. */
  readonly mineTimeoutMs?: number
}

export interface SeriesRunConfig<S extends SendStep> {
  /** One for each signed transaction, in order; the sender sets each one's state and hash. */
  readonly steps: readonly S[]
  /** Whose nonces the series holds, as the door spells the address; `undefined` tells the door nothing. */
  readonly address: string | undefined
  readonly signal: AbortSignal
  readonly wire: SeriesWire
  readonly hooks?: SeriesHooks
}

/** Why a series stopped on a step. `held-back` is `beforeSend`'s reason, which `reason` carries; the others are what the network answered. */
export type SeriesFailure = 'refused' | 'unanswered' | 'not-mined' | 'reverted' | 'no-status' | 'held-back'

export type SeriesEnd =
  | { readonly kind: 'done' }
  /** Stopped by `stop`: nothing more was sent. `during` is set when the send of step `at` failed after the stop, and says whether the node may have the transaction anyway. */
  | { readonly kind: 'stopped', readonly during?: { readonly at: number, readonly error: unknown, readonly unanswered: boolean } }
  | { readonly kind: 'failed', readonly at: number, readonly why: SeriesFailure, readonly error?: unknown, readonly reason?: string }

export interface SeriesRun<S extends SendStep> {
  /** Takes the signed transactions, one for each step in order; the door holds a nonce for each until its send is told. Throws when their number is not the steps', and still holds them to be let go. */
  readonly take: (bytes: readonly Uint8Array[]) => void
  /** Sends the series. Resolves with how it ended; rejects when `signal` aborts or something in this browser fails, with the bytes let go either way. */
  readonly send: () => Promise<SeriesEnd>
  /** Tells the door that every transaction whose send it was not told about was not sent, and drops the bytes. Safe to call again. */
  readonly release: () => void
  /** Makes the loop send nothing more once what is out is settled. Called only when `pending` is true: with nothing out the caller aborts the signal instead. */
  readonly stop: () => void
  /** Whether `stop` was called. */
  readonly stopped: () => boolean
  /** The step whose transaction is being handed to the node: the node may have it already, whether or not its answer ever arrives. */
  readonly sending: () => S | undefined
  /** Whether a transaction is handed to the node or sent and not seen mined, so that stopping has to wait for it. */
  readonly pending: () => boolean
  /** Whether a transaction that is not in flight can still be mined: one pending, or one whose hand-over was never answered, until the mine bound after it. */
  readonly outstanding: () => boolean
  /** How many signed transactions are still held: none once the run ended. */
  readonly held: () => number
}

const POLL_MS = 2_000
export const MINE_TIMEOUT_MS = 15 * 60_000

const codeOf = (error: unknown): unknown => typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined

export function createSeriesRun<S extends SendStep> (ports: SeriesSenderPorts, options: SeriesSenderOptions, config: SeriesRunConfig<S>): SeriesRun<S> {
  const { steps, address, signal, wire, hooks } = config
  const door = options.nonces ?? siteNonces
  const pollMs = options.pollMs ?? POLL_MS
  const mineTimeoutMs = options.mineTimeoutMs ?? MINE_TIMEOUT_MS
  const told = new Set<number>()
  let bytes: readonly Uint8Array[] = []
  let sending: S | undefined
  let stopped = false
  let holdUntil: number | undefined

  const pending = (): boolean => sending !== undefined || steps.some((step) => step.state === 'sent')

  /** Tells the door how the send of the step `at` ended, once. */
  function tell (at: number, outcome: SendOutcome): void {
    const raw = bytes[at]
    if (raw === undefined || told.has(at) || address === undefined) return
    told.add(at)
    door.sent(address, raw, outcome)
  }

  function release (): void {
    for (let at = 0; at < bytes.length; at += 1) tell(at, 'not-sent')
    // A record is kept for an hour after its end, and a series carries up to 17 MB of signed bytes that nothing reads now.
    bytes = []
  }

  /** The receipt of `hash`, polled until it is mined or the wait is over; a read that fails is tried again, since the transaction is on its way regardless. */
  async function mined (hash: string): Promise<{ readonly status: number | null } | 'timeout'> {
    const until = ports.now() + mineTimeoutMs
    for (;;) {
      signal.throwIfAborted()
      try {
        const receipt = await wire.receipt(hash, signal)
        if (receipt !== null) return receipt
      } catch (error) {
        if (signal.aborted) throw error
      }
      if (ports.now() >= until) return 'timeout'
      await ports.sleep(pollMs, signal)
    }
  }

  async function send (): Promise<SeriesEnd> {
    try {
      for (const [at, step] of steps.entries()) {
        signal.throwIfAborted()
        // A stopped series sends nothing more, also when the stop came between a receipt and the next send.
        if (stopped) return { kind: 'stopped' }
        if (hooks?.beforeSend !== undefined) {
          const reason = await hooks.beforeSend(at, signal)
          if (reason !== undefined) return { kind: 'failed', at, why: 'held-back', reason }
          signal.throwIfAborted()
        }
        let hash: string
        sending = step
        try {
          hash = await wire.send(bytes[at] as Uint8Array, signal)
        } catch (error) {
          tell(at, sendOutcomeOf(error))
          // A send that timed out may be in the node's pool all the same, so the account stays held for as long as it can mine.
          const unanswered = codeOf(error) === 'timeout'
          if (stopped) {
            // Stopped while this send was out: the account is free unless the node may have the transaction all the same, which only a timeout leaves open.
            step.state = unanswered ? 'failed' : 'skipped'
            if (unanswered) holdUntil = ports.now() + mineTimeoutMs
            return { kind: 'stopped', during: { at, error, unanswered } }
          }
          if (signal.aborted) throw error
          if (unanswered) holdUntil = ports.now() + mineTimeoutMs
          step.state = 'failed'
          return { kind: 'failed', at, why: unanswered ? 'unanswered' : 'refused', error }
        } finally {
          sending = undefined
        }
        tell(at, 'sent')
        step.hash = hash
        step.state = 'sent'
        const receipt = await mined(hash)
        if (stopped) {
          // Stopped while this transaction was out: it is waited for so the account stays held until it is mined, and nothing after it is sent.
          step.state = receipt === 'timeout' ? 'failed' : receipt.status === 1 ? 'mined' : 'failed'
          return { kind: 'stopped' }
        }
        if (receipt === 'timeout') {
          step.state = 'failed'
          return { kind: 'failed', at, why: 'not-mined' }
        }
        if (receipt.status === 1 || (receipt.status === 0 && hooks?.afterReceipt !== undefined && await hooks.afterReceipt(at, receipt, signal))) {
          step.state = 'mined'
          continue
        }
        step.state = 'failed'
        return { kind: 'failed', at, why: receipt.status === 0 ? 'reverted' : 'no-status' }
      }
      return { kind: 'done' }
    } finally {
      release()
      for (const step of steps) if (step.state === 'waiting') step.state = 'skipped'
    }
  }

  return {
    take (raw) {
      bytes = raw
      if (raw.length !== steps.length) throw new Error('the wallet signed another number of transactions than were planned')
    },
    send,
    release,
    stop: () => { stopped = true },
    stopped: () => stopped,
    sending: () => sending,
    pending,
    outstanding: () => pending() || (holdUntil !== undefined && ports.now() < holdUntil),
    held: () => bytes.length
  }
}
