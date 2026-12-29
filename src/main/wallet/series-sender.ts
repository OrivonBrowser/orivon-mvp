// The one sender of a signed series of Ethereum transactions, shared by every record that sends one (a storage plan, a site's series). The transactions go in the
// order they were signed, each only after the receipt of the one before shows status 1, and none is ever handed to the node twice. The sender tells the nonce door how every
// send ended (and that a transaction it never sent was not sent), so a payment from the account signs after the sent ones and never at a nonce a transaction of the series
// may still be mined at, and it drops the signed bytes when the run ends. It words nothing: a record turns the end it answers into its own states and sentences.
// A run with guards (a site's series) also reads the person's node before each step and while one is out; a run without them (a storage plan) reads nothing of its own, and holds
// at most the grant it was confirmed under.
// Durable: it imports no Electron.

import { checksHold, CHECK_READ_MS, readUntil } from './series-checks.js'
import type { SeriesCheck, SeriesRead } from './series-checks.js'
import { sendOutcomeOf, siteNonces } from './site-nonces.js'
import type { SendOutcome, SiteNonces } from './site-nonces.js'

export type SeriesStepState = 'waiting' | 'sent' | 'mined' | 'failed' | 'skipped'

/** Why a step of a series with guards did not go on, as the person is told; a step that was only never reached has none. */
export type SeriesStepReason = 'reverted' | 'no-status' | 'check-failed' | 'check-unreadable' | 'not-mined' | 'replaced' | 'refused' | 'unanswered' | 'network-changed' | 'revoked'

/** What the sender writes of a step; a record's own step carries more, and the sender never reads or writes the rest. A run with guards also writes the last four. */
export interface SendStep {
  hash: string | null
  state: SeriesStepState
  reason?: SeriesStepReason | null
  /** The condition that did not hold, or could not be read. */
  check?: number | null
  /** The block the receipt shows. */
  block?: number | null
  /** What the transaction cost, from its receipt: gas used times the price paid, in hex wei. */
  cost?: string | null
}

/** What a receipt shows. A series with guards reads its block and cost from it, when the wire gives them. */
export interface SeriesReceipt {
  readonly status: number | null
  readonly blockNumber?: number
  readonly gasUsed?: number
  /** A hex quantity. */
  readonly effectiveGasPrice?: string
}

/** The two calls a series is sent with. `receipt` answers `null` while the transaction is not mined. */
export interface SeriesWire {
  readonly send: (raw: Uint8Array, signal: AbortSignal) => Promise<string>
  readonly receipt: (hash: string, signal: AbortSignal) => Promise<SeriesReceipt | null>
}

/** What a record may add to the loop; both are optional, and a hook that throws ends the run as an error in this browser. */
export interface SeriesHooks {
  /** Asked before the step `at` is sent: an answer is the reason to stop there, and nothing more is sent. */
  readonly beforeSend?: (at: number, signal: AbortSignal) => Promise<string | undefined>
  /** Asked when the transaction of the step `at` was mined and reverted (status 0): `true` takes the step as mined all the same, which the series then goes on from. */
  readonly afterReceipt?: (at: number, receipt: SeriesReceipt, signal: AbortSignal) => Promise<boolean>
}

/** What a series a site asked for is held to before each step, and while one is out. Every read is the wallet's own, through the person's node. */
export interface SeriesGuards {
  /** The network the person confirmed the series on. */
  readonly chainId: number
  /** The address every transaction is sent from, as the node spells it. */
  readonly signer: string
  /** The nonce each step was signed at, in order. */
  readonly nonces: readonly number[]
  /** The conditions of each step, in order; a step with none has an empty list. */
  readonly checks: readonly (readonly SeriesCheck[])[]
  readonly read: SeriesRead
  /** Whether the site still holds the grant the series was confirmed under; asked before each step. */
  readonly granted: (signal: AbortSignal) => Promise<boolean>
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
  /** Set for a series a site asked for; a storage plan has none. */
  readonly guards?: SeriesGuards
  /** Set for a run with no `guards` that still holds a grant (a storage plan): asked before each step, so a grant the person removed stops the steps not yet sent, and nothing else is read. Ignored with `guards`, which carry their own. */
  readonly granted?: SeriesGuards['granted']
}

/**
 * Why a series stopped on a step. `held-back` is `beforeSend`'s reason, which `reason` carries. `replaced` is a transaction another one took the nonce of, and the last four are
 * what the guards found: the network, the grant, or the condition `check` names (a step that did not go out, except `replaced` and `network-changed` while one was out).
 */
export type SeriesFailure = 'refused' | 'unanswered' | 'not-mined' | 'reverted' | 'no-status' | 'held-back' | 'replaced' | 'network-changed' | 'revoked' | 'check-failed' | 'check-unreadable'

export type SeriesEnd =
  | { readonly kind: 'done' }
  /** Stopped by `stop`: nothing more was sent. `during` is set when the send of step `at` failed after the stop, and says whether the node may have the transaction anyway. */
  | { readonly kind: 'stopped', readonly during?: { readonly at: number, readonly error: unknown, readonly unanswered: boolean } }
  | { readonly kind: 'failed', readonly at: number, readonly why: SeriesFailure, readonly check?: number, readonly error?: unknown, readonly reason?: string }

export interface SeriesRun<S extends SendStep> {
  /** Takes the signed transactions, one for each step in order; the door holds a nonce for each until its send is told. Throws when their number is not the steps', and still holds them to be let go. */
  readonly take: (bytes: readonly Uint8Array[]) => void
  /** Sends the series, once: a second call rejects, so no transaction is handed to the node twice. Resolves with how it ended; rejects when `signal` aborts or something in this browser fails, with the bytes let go either way. */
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
/** How often the count of the signer, and the network, are read while a transaction is waited for. */
const WATCH_MS = 10_000

type Outcome = SeriesReceipt | 'timeout' | 'replaced' | 'network-changed'

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** Gas used times the price paid, as the hex quantity the node standard spells an amount in; undefined when the receipt gives either in a form this cannot read. */
function costOf (receipt: SeriesReceipt): string | undefined {
  const { gasUsed, effectiveGasPrice } = receipt
  if (!isCount(gasUsed) || typeof effectiveGasPrice !== 'string' || !/^0x[0-9a-f]+$/i.test(effectiveGasPrice)) return undefined
  return `0x${(BigInt(gasUsed) * BigInt(effectiveGasPrice)).toString(16)}`
}

const codeOf = (error: unknown): unknown => typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined

export function createSeriesRun<S extends SendStep> (ports: SeriesSenderPorts, options: SeriesSenderOptions, config: SeriesRunConfig<S>): SeriesRun<S> {
  const { steps, address, signal, wire, hooks, guards, granted } = config
  const door = options.nonces ?? siteNonces
  const pollMs = options.pollMs ?? POLL_MS
  const mineTimeoutMs = options.mineTimeoutMs ?? MINE_TIMEOUT_MS
  const told = new Set<number>()
  let bytes: readonly Uint8Array[] = []
  let sending: S | undefined
  let started = false
  let stopped = false
  let holdUntil: number | undefined
  /** The block the last receipt showed: the conditions of the next step are read at one at or after it. */
  let lastBlock: number | undefined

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

  /** What a step of a series with guards ended as, for the record that words it; a run without guards writes nothing of the kind. */
  function note (step: S, reason: SeriesStepReason | undefined, check?: number): void {
    if (guards === undefined || reason === undefined) return
    step.reason = reason
    if (check !== undefined) step.check = check
  }

  /** The block and the cost a receipt shows. */
  function record (step: S, receipt: SeriesReceipt): void {
    if (guards === undefined) return
    if (isCount(receipt.blockNumber)) {
      step.block = receipt.blockNumber
      lastBlock = receipt.blockNumber
    }
    const cost = costOf(receipt)
    if (cost !== undefined) step.cost = cost
  }

  /** The end of the step `at` when its guards stop it, and what the step is noted as. */
  function stopAt (at: number, step: S, why: 'revoked' | 'network-changed' | 'check-failed' | 'check-unreadable', check?: number): SeriesEnd {
    note(step, why, check)
    return { kind: 'failed', at, why, ...(check === undefined ? {} : { check }) }
  }

  /** Whether the count of the signer shows its transaction at the nonce of the step `at` was taken by another: a read that fails shows nothing. */
  async function countPast (g: SeriesGuards, at: number): Promise<boolean> {
    try {
      const count = await g.read('getTransactionCount', [g.signer, 'latest'], signal)
      const nonce = g.nonces[at]
      return isCount(count) && nonce !== undefined && count > nonce
    } catch (error) {
      if (signal.aborted) throw error
      return false
    }
  }

  /** Whether the node answers for the network the person confirmed: false when it answers for another, undefined when it could not be read for the window of a read. */
  async function sameNetwork (g: SeriesGuards): Promise<boolean | undefined> {
    const chain = await readUntil(ports, signal, ports.now() + CHECK_READ_MS, pollMs, async () => {
      const id = await g.read('chainId', [], signal)
      return isCount(id) ? id : undefined
    })
    return chain === undefined ? undefined : chain === g.chainId
  }

  /** What the guards say before the step `at` is sent: the grant, the network, the conditions (read at a block with the step before in it), and the network again. */
  async function guardsBefore (g: SeriesGuards, at: number, step: S): Promise<SeriesEnd | undefined> {
    if (!await g.granted(signal)) return stopAt(at, step, 'revoked')
    signal.throwIfAborted()
    const checks = g.checks[at] ?? []
    const wrongNetwork = async (): Promise<SeriesEnd | undefined> => {
      const same = await sameNetwork(g)
      signal.throwIfAborted()
      return same === true ? undefined : stopAt(at, step, same === false ? 'network-changed' : 'check-unreadable')
    }
    const early = await wrongNetwork()
    if (early !== undefined || checks.length === 0) return early
    const verdict = await checksHold(g.read, ports, { signer: g.signer, checks, previousBlock: lastBlock, readMs: CHECK_READ_MS, pollMs }, signal)
    signal.throwIfAborted()
    if (!verdict.held) return stopAt(at, step, verdict.why, verdict.check)
    // Reading the conditions took time, and the person may have changed the network meanwhile.
    return await wrongNetwork()
  }

  /** Whether the transaction `hash` of the step `at` can no longer be mined where it was sent: the network is another, or another transaction took its nonce and no receipt shows it. */
  async function outrun (g: SeriesGuards, at: number, hash: string): Promise<SeriesReceipt | 'replaced' | 'network-changed' | undefined> {
    try {
      const chain = await g.read('chainId', [], signal)
      if (isCount(chain) && chain !== g.chainId) return 'network-changed'
      if (!await countPast(g, at)) return undefined
      // The transaction may have been mined between the two reads.
      return await wire.receipt(hash, signal) ?? 'replaced'
    } catch (error) {
      if (signal.aborted) throw error
      return undefined
    }
  }

  /** The receipt of `hash`, polled until it is mined or the wait is over; a read that fails is tried again, since the transaction is on its way regardless. */
  async function mined (hash: string, at: number): Promise<Outcome> {
    const until = ports.now() + mineTimeoutMs
    let watchAt = ports.now() + WATCH_MS
    for (;;) {
      signal.throwIfAborted()
      try {
        const receipt = await wire.receipt(hash, signal)
        if (receipt !== null) return receipt
      } catch (error) {
        if (signal.aborted) throw error
      }
      if (guards !== undefined && ports.now() >= watchAt) {
        watchAt = ports.now() + WATCH_MS
        const over = await outrun(guards, at, hash)
        if (over !== undefined) return over
      }
      if (ports.now() >= until) return 'timeout'
      await ports.sleep(pollMs, signal)
    }
  }

  async function send (): Promise<SeriesEnd> {
    // A second run of the loop would hand the same transactions to the node again, and its end would drop the bytes of the first.
    if (started) throw new Error('a series is sent once')
    started = true
    try {
      for (const [at, step] of steps.entries()) {
        signal.throwIfAborted()
        // A stopped series sends nothing more, also when the stop came between a receipt and the next send.
        if (stopped) return { kind: 'stopped' }
        if (guards !== undefined) {
          const stop = await guardsBefore(guards, at, step)
          if (stop !== undefined) return stop
        } else if (granted !== undefined && !await granted(signal)) {
          step.reason = 'revoked'
          return { kind: 'failed', at, why: 'revoked' }
        }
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
          // A refusal while the count of the signer is past the nonce is another transaction's: the nonce is taken, which the person is told apart from a refusal.
          const taken = !unanswered && !stopped && guards !== undefined && await countPast(guards, at)
          if (stopped) {
            // Stopped while this send was out: the account is free unless the node may have the transaction all the same, which only a timeout leaves open.
            step.state = unanswered ? 'failed' : 'skipped'
            if (unanswered) {
              holdUntil = ports.now() + mineTimeoutMs
              note(step, 'unanswered')
            }
            return { kind: 'stopped', during: { at, error, unanswered } }
          }
          if (signal.aborted) throw error
          if (unanswered) holdUntil = ports.now() + mineTimeoutMs
          step.state = 'failed'
          const why = unanswered ? 'unanswered' : taken ? 'replaced' : 'refused'
          note(step, why)
          return { kind: 'failed', at, why, error }
        } finally {
          sending = undefined
        }
        tell(at, 'sent')
        step.hash = hash
        step.state = 'sent'
        const receipt = await mined(hash, at)
        if (stopped) {
          // Stopped while this transaction was out: it is waited for so the account stays held until it is mined, and nothing after it is sent.
          const ok = typeof receipt === 'object' && receipt.status === 1
          step.state = ok ? 'mined' : 'failed'
          if (typeof receipt === 'object') record(step, receipt)
          if (!ok) note(step, typeof receipt === 'object' ? (receipt.status === 0 ? 'reverted' : 'no-status') : receipt === 'timeout' ? 'not-mined' : receipt)
          return { kind: 'stopped' }
        }
        if (typeof receipt === 'string') {
          const why = receipt === 'timeout' ? 'not-mined' : receipt
          step.state = 'failed'
          note(step, why)
          return { kind: 'failed', at, why }
        }
        record(step, receipt)
        const accept = receipt.status === 0 ? hooks?.afterReceipt : undefined
        // A check that cannot be read for its window accepts nothing: the step ends as the receipt shows it, and holds the account no longer.
        if (receipt.status === 1 || (accept !== undefined && await readUntil(ports, signal, ports.now() + CHECK_READ_MS, pollMs, async () => await accept(at, receipt, signal)) === true)) {
          step.state = 'mined'
          continue
        }
        step.state = 'failed'
        note(step, receipt.status === 0 ? 'reverted' : 'no-status')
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
