// The step a payment's facilitator asks for after a wait, such as taking coins back from a lock: a Bitcoin spend of coins locked to
// the leg's key, which the facilitator's page writes and the person signs. Each call does one thing and hands the state back, and the
// runner writes it to disk before the next call: the person's own address the step pays, then the signed bytes, then the send, which
// goes on until a block has them. Signed bytes are never made twice. The page is needed to write the step, never to send it. The
// wallet signs only a spend that pays an address it proves is the person's (`packages/coin-lib/btc/swap-refund-call.ts`).

import { bytesToHex } from '@noble/hashes/utils.js'
import { BITCOIN_CODE } from '../../../payments/assets.js'
import { settledAt } from '../../../standards/coins/index.js'
import { holdsLegKey } from '../leg-key.js'
import { codeOfLeg } from '../leg-names.js'
import type { SendSigned } from './chain-port.js'
import type { LegExecutor, LegState, Payer } from './executor.js'
import { LegError, RefundAccountError, refuse } from './executor.js'
import type { PaymentPorts, PortsFor } from './ports.js'

/** What a step pays per virtual byte when the node has no estimate: a step waits for no estimator. *Provisional*: the rates a real node answers when a step is due settle it. */
export const FALLBACK_STEP_RATE = 10
export const MAX_STEP_RATE = 500
/** How long the wallet has to give a fresh address before the step pays the address the wallet pays from. *Provisional*: a measured answering time of an Account on a real profile settles it. */
export const FRESH_ADDRESS_MS = 20_000
const MAX_PSBT_BYTES = 10_000

export interface LaterStepDeps {
  readonly portsFor: PortsFor
  /** How the signed step is sent, as every signed transaction of a payment is. */
  readonly send: SendSigned
  /** The page's `next`: the transaction that moves the leg on, paying `details.address`. */
  readonly next: (origin: string, transaction: string, keep: string, details: { readonly address: string, readonly feeRate: number }, signal: AbortSignal) => Promise<unknown>
  /** What the leg has become since the step was asked for, judged as any payout is, or undefined while it goes on. `stepMined`: the person's step is in a block. */
  readonly recheck?: (state: LegState, payer: Payer, signal: AbortSignal, stepMined?: boolean) => Promise<LegState | undefined>
  readonly freshAddressMs?: number
  readonly log?: (message: string) => void
}

type Step = NonNullable<LegState['step']>
type PayTo = NonNullable<LegState['payTo']>

interface Spend { readonly psbt: Uint8Array, readonly ends: Step['ends'] }

function readSpend (answer: unknown): Spend | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined
  const { kind, standard, psbt, ends } = answer as Record<string, unknown>
  if (kind !== 'spend' || standard !== 'BTC_0_1' || !(psbt instanceof Uint8Array) || psbt.length === 0 || psbt.length > MAX_PSBT_BYTES) return undefined
  return ends === 'returned' || ends === 'sent' ? { psbt, ends } : undefined
}

async function ask<T> (work: () => Promise<T>, what: string): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof LegError ? error : new LegError('unavailable', what)
  }
}

/**
 * What `executor`'s `status` says now of a leg with a step due: it may have been paid after all, or the coins may have come back another way. A service that says it failed takes no step
 * away from the person: that ends the leg only once their step is in a block, when nothing of theirs is still owed.
 */
export function judgedSince (executor: Pick<LegExecutor, 'advance'>): NonNullable<LaterStepDeps['recheck']> {
  return async (state, _payer, signal, stepMined) => {
    const { step: _step, ...unsigned }: LegState = state
    const found = await executor.advance(unsigned, signal)
    return found.phase === 'done' || found.phase === 'refunded' || (stepMined === true && found.phase === 'failed') ? found : undefined
  }
}

/** The `refund` of an executor whose legs a facilitator's page follows. */
export function createLaterStep (deps: LaterStepDeps): (state: LegState, payer: Payer, signal: AbortSignal) => Promise<LegState> {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  /** By the deposit's id: an address taken and a step signed that the state the caller holds may not have yet, handed back until it does. */
  const addresses = new Map<string, PayTo>()
  const signed = new Map<string, Step>()

  async function freshAddress (btc: PaymentPorts['btc'], signal: AbortSignal): Promise<PayTo | string> {
    const timer = AbortSignal.timeout(deps.freshAddressMs ?? FRESH_ADDRESS_MS)
    const stop = AbortSignal.any([signal, timer])
    const gone = new Promise<never>((_resolve, reject) => { stop.addEventListener('abort', () => { reject(new Error('the wallet did not answer in time')) }, { once: true }) })
    try {
      const answer = await Promise.race([btc.freshAddress(stop), gone])
      return answer.ok ? { address: answer.address, path: answer.path } : answer.reason
    } catch (error) {
      if (signal.aborted) throw new LegError('unavailable', 'the step was stopped')
      return `the wallet could not be asked (${error instanceof Error ? error.message : String(error)})`
    }
  }

  async function sign (state: LegState, payer: Payer, signal: AbortSignal): Promise<LegState> {
    const { key, keep } = state
    if (key === undefined || keep === undefined) return refuse('this leg holds no key and note to take a step with')
    const later = await deps.recheck?.(state, payer, signal)
    if (later !== undefined) return later
    if (!await holdsLegKey(deps.portsFor, key, payer, signal)) throw new RefundAccountError(key.account)
    const ports = deps.portsFor(state.payer)
    let { payTo } = state
    let address = payTo?.address
    if (payTo === undefined) {
      const taken = addresses.get(state.txid) ?? await freshAddress(ports.btc, signal)
      if (typeof taken !== 'string') {
        addresses.set(state.txid, taken)
        return { ...state, payTo: taken }
      }
      log(`[payments] a later step pays the address the wallet pays from, not a new address of the person's own: ${taken}`)
      address = await ask(async () => await ports.btc.address(payer, signal), 'the wallet could not give the address to pay')
    }
    const estimate = await ports.btc.feeRate(signal).catch(() => null)
    const feeRate = estimate === null || !(estimate >= 1) ? FALLBACK_STEP_RATE : Math.min(Math.ceil(estimate), MAX_STEP_RATE)
    const spend = readSpend(await ask(async () => await deps.next(state.payer, state.txid, keep, { address: address as string, feeRate }, signal), 'the integration did not write the next step'))
    if (spend === undefined) return refuse('the integration wrote no step the wallet can sign')
    const made = await ask(async () => await ports.sign.leafSpend(spend.psbt, key.index, payer, signal, payTo?.path), 'the wallet could not sign the step')
    const step: Step = { hex: bytesToHex(made.raw), txid: made.txid, ends: spend.ends }
    signed.set(state.txid, step)
    return { ...state, step }
  }

  async function send (state: LegState, step: Step, payer: Payer, signal: AbortSignal): Promise<LegState> {
    const { btc } = deps.portsFor(state.payer)
    // The node may hold the bytes already and refuse them: whether it shows them is what decides.
    await deps.send({ code: codeOfLeg(state), raw: step.hex, payer: state.payer }, signal)
    const seen = await btc.confirmations(step.txid, signal).catch(() => undefined)
    const mined = typeof seen === 'number' && settledAt(BITCOIN_CODE, seen)
    if (mined && step.ends === 'returned') return { ...state, phase: 'refunded' }
    // Bytes no node shows may have lost to another spend of the same coins. A mined step that was to pay out says nothing of what the payee got: the wallet signs only a spend to
    // the person's own address, so the leg ends by what the facilitator says and what is proved of it, as any payout does.
    if (mined || seen === null) {
      const later = await deps.recheck?.(state, payer, signal, mined).catch(() => undefined)
      if (later !== undefined) return later
    }
    return state
  }

  return async (state, payer, signal) => {
    if (state.phase !== 'refund-pending') return refuse('this leg has no step due')
    if (state.step !== undefined) {
      signed.delete(state.txid)
      addresses.delete(state.txid)
      return await send(state, state.step, payer, signal)
    }
    const made = signed.get(state.txid)
    return made === undefined ? await sign(state, payer, signal) : { ...state, step: made }
  }
}
