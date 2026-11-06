// The Boltz leg: Bitcoin locked on chain to the swap the facilitator kept, a Lightning payment made by the service, and the way back if it
// does not. Everything about a swap is read from its kept record and rebuilt from the browser's own inputs before coins are locked to
// it; nothing Boltz says moves a leg except the word that the invoice is paid, and even that ends the leg only with the preimage on
// chain. The refund never depends on Boltz: the tip comes from the person's own Bitcoin node, the refund is built from the record, and it
// is signed by the person's refund key after the person confirms it on a tab, or over the wallet's activity page when there is none.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { BITCOIN, BOLTZ_FACILITATOR_ID, LIGHTNING, LOCKUP_CONFIRMATION_SECONDS, SWAP_TIMEOUT_MAX_BLOCKS } from '../../../payments/facilitators/boltz.js'
import type { AskFreshRefund, BoltzNetwork, FreshRefund, RefundAddress } from '../../../payments/facilitators/boltz.js'
import { refundAddressFits, rebuildSwap } from '../../../payments/facilitators/boltz-record.js'
import type { RebuiltSwap } from '../../../payments/facilitators/boltz-record.js'
import { Bolt11Error, decodeBolt11 } from '../../../payments/lightning/bolt11.js'
import { sameAsset } from '../../../payments/types.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { buildSwapRefund, MAX_REFUND_FEE_RATE, REFUND_SEQUENCE } from '../../../wallet/btc/swap-refund.js'
import type { Lockup } from '../../../wallet/btc/swap-refund.js'
import { classifySpend, readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import type { KeptSwap, BoltzSwapStore } from '../swap-store.js'
import { abandonBitcoin, advanceBitcoin, BITCOIN_CONFIRMATIONS, SEEN_STEP_MS, signPayment, supersededSend, unshownSend } from './bitcoin-transfer.js'
import type { BitcoinDeps } from './bitcoin-transfer.js'
import type { BoltzPorts } from './boltz-ports.js'
import type { ConfirmedLeg, LegExecutor, LegState, Payer } from './executor.js'
import { createGraces, failed, isAbsorbing, isWatchedLockup, LegError, LOCKUP_REFUNDED_FAILURE, LOCKUP_SPENT_ELSEWHERE_FAILURE, RefundAccountError, refuse, sendRecorded, sentLately, SUPERSEDED_FAILURE, undelivered, WATCHED_LOCKUP_FAILURE } from './executor.js'
import { createUnresolvedSends } from './unresolved-sends.js'
import type { UnresolvedSends } from './unresolved-sends.js'

export const BOLTZ_EXECUTOR_ID = 'boltz-swap'

/** The blocks that must remain before the refund height for coins to be locked: three to confirm, and the rest for the service to pay. *Provisional*. */
export const LOCKUP_MIN_BLOCKS = 36
/** What a refund pays per virtual byte when the node has no estimate: a refund waits for no estimator. *Provisional*: the fee rates a real node answers when a refund is due, seen in a run of PT-FX-83-1 on the real network, settle it. */
export const FALLBACK_REFUND_RATE = 10
/** How long a refund waits for the wallet to give a fresh address before it pays the address the wallet pays from instead. *Provisional*: a measured time the Account takes to answer for an address on a real profile settles it. */
export const REFUND_ADDRESS_MS = 20_000
/** The words of the service that say the invoice is paid; the leg ends only when the preimage is on chain too. */
export const PAID_WORDS: ReadonlySet<string> = new Set(['invoice.paid', 'transaction.claim.pending', 'transaction.claimed'])
/** After a status the service could not answer, it is not asked for this long, doubling each failure up to the ceiling. */
export const STATUS_BACKOFF_MS = 60_000
export const STATUS_BACKOFF_CEILING_MS = 900_000
/** The transactions of the swap address read when looking for what spent the lockup. */
const MAX_SPENDS_READ = 8
const MSAT_PER_SAT = 1000n

export interface BoltzExecutorDeps {
  readonly now: () => number
  /** A clock a step of the wall clock cannot move (`performance.now`): the grace after a send is measured on both. */
  readonly monotonic: () => number
  readonly network: BoltzNetwork
  readonly swaps: Pick<BoltzSwapStore, 'find' | 'settle' | 'update'>
  /** The ports for the site at `origin`. */
  readonly portsFor: (origin: string) => BoltzPorts
  /**
   * A fresh address of the person's own Bitcoin list for a refund to pay, asked for when the refund falls due and never before: the address and the path
   * it is derived at, or the words of why the wallet gave none. The wallet keeps the index only after the address has been made and `accept` has judged it,
   * and not at all once the signal has fired. Left out, a refund pays the address the wallet pays from.
   */
  readonly refundAddress?: AskFreshRefund
  /** How long the wallet has to give it; `REFUND_ADDRESS_MS` when left out. */
  readonly refundAddressMs?: number
  /** Where the executor says what it decided that the person cannot see; the lines reach the report. */
  readonly log?: (message: string) => void
  /** The Bitcoin sends that were tried and that no node shows, shared with the other executors that send Bitcoin: a new payment is built against the coins they spend. */
  readonly unresolved?: UnresolvedSends
}

interface Kept {
  readonly record: KeptSwap
  readonly rebuilt: RebuiltSwap
}

/** What spent the lockup, as far as the chain shows. `wrong`: a claim whose preimage is not the one of the invoice. */
type Spend =
  | { readonly kind: 'claim', readonly preimage: Uint8Array }
  | { readonly kind: 'refund', readonly txid: string }
  | { readonly kind: 'wrong' | 'other' | 'none' }

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])
const unavailable = (what: string): LegError => new LegError('unavailable', what)

/** A read of a service the leg needs that did not answer. */
async function read<T> (work: () => Promise<T>, what: string): Promise<T> {
  try {
    return await work()
  } catch (error) {
    throw error instanceof LegError ? error : unavailable(what)
  }
}

export function createBoltzExecutor (deps: BoltzExecutorDeps): LegExecutor {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  /** The refunds signed in this launch, by the lockup's id, so that one whose broadcast failed is sent again and never asked for twice. */
  const signedRefunds = new Map<string, Uint8Array>()
  /** A fresh address the wallet kept and the swap's record could not, by swap id: asked for again, it is used again and no second index is taken. */
  const unrecorded = new Map<string, RefundAddress>()
  const statusSkips = new Map<string, { readonly failures: number, readonly until: number }>()
  const graces = createGraces(deps.now, deps.monotonic)

  const unresolved = deps.unresolved ?? createUnresolvedSends()
  const bitcoinOf = (ports: BoltzPorts): BitcoinDeps => ({ now: deps.now, graces, btc: ports.btc, sign: ports.sign, unresolved })

  function keptAt (address: string): Kept | null {
    const record = deps.swaps.find(address)
    const rebuilt = record === undefined || record.network !== deps.network ? null : rebuildSwap(record)
    return record === undefined || rebuilt === null ? null : { record, rebuilt }
  }

  function lockupOf (state: LegState, kept: Kept): Lockup | null {
    const made = readSignedBitcoinTransaction(hexToBytes(state.signedHex))
    if (made === null || made.txid !== state.txid) return null
    const amount = BigInt(kept.record.expectedAmount)
    const vout = made.outputs.findIndex((output) => sameBytes(output.script, kept.rebuilt.outputScript) && output.amount === amount)
    return vout === -1 ? null : { txid: made.txid, vout, sats: amount }
  }

  /** Whether the chain shows the lockup spent, and how: the one thing about a payment Boltz cannot make us believe. */
  async function spendOf (ports: BoltzPorts, kept: Kept, lockup: Lockup, signal: AbortSignal): Promise<Spend> {
    const outpoint = { txid: lockup.txid, index: lockup.vout }
    const ids = await ports.chain.history(kept.record.address, signal)
    // Only a transaction that spent from the address can be the claim or the refund: payments to a public address cannot push it out of the bound.
    for (const { txid: id } of ids.filter((candidate) => candidate.txid !== lockup.txid && candidate.sats < 0).slice(0, MAX_SPENDS_READ)) {
      const raw = await ports.chain.raw(id, signal)
      const tx = raw === null ? null : readSpendingTransaction(raw)
      // The bytes must be the transaction asked for: a node that answers with another one is not believed.
      if (tx === null || tx.txid !== id) continue
      const spend = classifySpend(tx, outpoint, kept.rebuilt.claimLeaf, kept.rebuilt.refundLeaf)
      if (spend === null) continue
      if (spend.kind === 'refund') return { kind: 'refund', txid: id }
      if (spend.kind !== 'claim') return { kind: spend.kind }
      return sameBytes(sha256(spend.preimage), kept.rebuilt.paymentHash) ? { kind: 'claim', preimage: spend.preimage } : { kind: 'wrong' }
    }
    return { kind: 'none' }
  }

  /** The service's word for the swap, undefined when it could not be asked or is not asked just now. */
  async function statusOf (ports: BoltzPorts, id: string, signal: AbortSignal): Promise<string | null | undefined> {
    const skip = statusSkips.get(id)
    if (skip !== undefined && deps.now() < skip.until) return undefined
    try {
      const word = await ports.service.status(id, signal)
      statusSkips.delete(id)
      return word
    } catch {
      const failures = (skip?.failures ?? 0) + 1
      statusSkips.set(id, { failures, until: deps.now() + Math.min(STATUS_BACKOFF_MS * 2 ** (failures - 1), STATUS_BACKOFF_CEILING_MS) })
      return undefined
    }
  }

  /** Whether coins sent now would be locked after the invoice ran out or with too few blocks left for the service to pay. */
  function lapsed (record: KeptSwap, tip: number): boolean {
    return decodeBolt11(record.invoice).expiresAt * 1000 <= deps.now() + LOCKUP_CONFIRMATION_SECONDS * 1000 || record.timeoutBlockHeight - tip < LOCKUP_MIN_BLOCKS
  }

  async function start (input: ConfirmedLeg, signal: AbortSignal): Promise<LegState> {
    const { leg, prepared, payer, destination } = input
    if (leg.facilitator !== BOLTZ_FACILITATOR_ID || leg.mechanism !== 'lightning' || !sameAsset(leg.from, BITCOIN) || !sameAsset(leg.to, LIGHTNING)) return refuse('not a leg of the Boltz swap')
    const kept = keptAt(prepared.target)
    if (kept === null) return refuse('the swap for this payment is not kept, or is not consistent')
    const { record } = kept
    const expected = BigInt(record.expectedAmount)
    const sats = BigInt(record.invoiceSats)
    if (prepared.target !== record.address || prepared.input !== expected || prepared.output !== sats || leg.output !== sats || expected < sats || expected > leg.input) return refuse('the amounts of the leg do not match the kept swap')

    let invoice
    try {
      invoice = decodeBolt11(destination)
    } catch (error) {
      if (error instanceof Bolt11Error) return refuse('the invoice cannot be paid')
      throw error
    }
    if (destination.toLowerCase() !== record.invoice || bytesToHex(invoice.paymentHash) !== record.paymentHash || invoice.amountMsat !== sats * MSAT_PER_SAT) return refuse('the invoice is not the one the swap was made for')
    if (deps.now() + LOCKUP_CONFIRMATION_SECONDS * 1000 >= invoice.expiresAt * 1000) return refuse('the invoice lapses before the lockup would confirm')

    const ports = deps.portsFor(payer.origin)
    const tip = await read(async () => await ports.chain.tip(signal), 'the Bitcoin node could not tell the height of the chain')
    const blocks = record.timeoutBlockHeight - tip
    if (blocks < LOCKUP_MIN_BLOCKS) return refuse('too few blocks remain before the swap can be refunded to lock coins in it')
    if (blocks > SWAP_TIMEOUT_MAX_BLOCKS) return refuse('the refund height of the swap is beyond what Orivon accepts')
    // The wallet must be able to give back the key the refund is signed with, or the coins would be locked with no way back.
    const key = await ports.sign.refundKey(record.refundIndex, payer, signal).catch((error: unknown) => { throw error instanceof LegError ? error : unavailable('the wallet could not give the refund key') })
    if (bytesToHex(key) !== record.refundPublicKey) return refuse('the wallet\'s refund key is not the one the swap was made for')
    // Coins sent to this swap already are not sent twice.
    if ((await read(async () => await ports.chain.history(record.address, signal), 'the Bitcoin node could not list the swap address')).length > 0) return refuse('coins were already sent to this swap')

    const signed = await signPayment(bitcoinOf(ports), { payer, destination: record.address, amount: expected }, signal)
    return {
      executor: BOLTZ_EXECUTOR_ID,
      phase: 'signed',
      network: 'bitcoin',
      payer: payer.origin,
      from: signed.from,
      signedHex: bytesToHex(signed.raw),
      txid: signed.txid,
      expected: { kind: 'bitcoin', to: record.address, amount: expected.toString() },
      signedAt: deps.now(),
      refundAfterBlock: record.timeoutBlockHeight
    }
  }

  /** The leg ended paid: the chain shows the claim with the preimage of the invoice, which is the payee's proof, and any refund the leg held is dropped. */
  function claimed (state: LegState, kept: Kept, preimage: Uint8Array): LegState {
    signedRefunds.delete(state.txid)
    deps.swaps.settle(kept.record.id)
    const { refundHex: _held, ...rest } = state
    return { ...rest, phase: 'done', preimage: bytesToHex(preimage), delivered: kept.record.invoiceSats.toString() }
  }

  async function advance (state: LegState, signal: AbortSignal): Promise<LegState> {
    const next = await step(state, signal)
    unresolved.track(next, sendRecorded(next, graces))
    return next
  }

  async function step (state: LegState, signal: AbortSignal): Promise<LegState> {
    if (isAbsorbing(state.phase) || state.phase === 'refund-pending' || state.phase === 'refunded') return state
    const kept = keptAt(state.expected.to)
    // A leg whose record is gone or whose bytes are not the record's lockup is neither sent nor ended: coins may be locked in it, and ending it would end the way back.
    const lockup = kept === null ? null : lockupOf(state, kept)
    if (kept === null || lockup === null) return state
    const ports = deps.portsFor(state.payer)
    const tip = await ports.chain.tip(signal).catch(() => undefined)
    const due = tip !== undefined && tip >= kept.record.timeoutBlockHeight

    let current = state
    let locked: boolean
    // The node holds the lockup but no block has it: its refund is signed against a block's lockup only, for bytes still in a mempool can be dropped from it.
    let unmined = false
    if (due) {
      // At the refund height nothing is sent: the invoice has lapsed, so a lockup sent now would lock coins for nothing. Only what the chain shows is read.
      const seen = await ports.btc.confirmations(current.txid, signal).catch(() => undefined)
      if (seen === undefined) return current
      // A block shows the lockup when the node counts a confirmation for it or the swap address lists it with the height of a block. Bytes alone show none.
      let mined = seen !== null && seen >= BITCOIN_CONFIRMATIONS
      if (seen === null) {
        // One read that found nothing is not proof of that: the swap address's own list is. A lockup it lists is locked; when it cannot be read, the lockup's own bytes from the node show it, and with neither the leg waits.
        const listed = await ports.chain.history(kept.record.address, signal).catch(() => undefined)
        if (listed === undefined) {
          const held = await ports.chain.raw(current.txid, signal).catch(() => null)
          if (held === null || readSpendingTransaction(held)?.txid !== current.txid) return current
        } else {
          const touch = listed.find((entry) => entry.txid === current.txid)
          if (touch === undefined) {
            if (!sendRecorded(current, graces)) return sentLately(current, graces) ? current : failed(current, 'the coins were not on the chain when the swap could be refunded')
            return await lockupGone(current, kept, ports, signal)
          }
          mined = touch.height !== null
        }
      }
      unmined = !mined
      // A lockup held in a mempool is sighted at each step, so that the days a node may stay without it count from the last time it was found.
      if (unmined && (current.seenAt === undefined || deps.now() - current.seenAt >= SEEN_STEP_MS)) current = { ...current, seenAt: deps.now() }
      locked = true
      current = { ...current, phase: 'confirming' }
    } else {
      if (current.phase === 'signed') {
        // Bytes never sent are checked again before they are: a relaunch or an outage may have held them past the invoice or the safe height.
        const seen = await ports.btc.confirmations(current.txid, signal).catch(() => undefined)
        if (seen === undefined) return current
        if (seen === null) {
          if (tip === undefined) return current
          // A lockup of which a send was recorded (timed out, or cut off by a quit) may still be taken and mined, and it was never ended by the node's silence:
          // the leg stays as it is, polled, and the swap record is kept, so that a block that has the lockup late is found at the refund height and the refund
          // is made from the record. Only a lockup nothing was sent of is called never locked, and then only a grace after signing and after the launch.
          if (lapsed(kept.record, tip)) return sendRecorded(current, graces) || sentLately(current, graces) ? current : failed(current, 'the swap lapsed before the coins were locked')
        }
      }
      // Bytes the node forgot are sent again only while the swap could still be paid: a late confirmation after the invoice lapsed would lock coins for nothing.
      const stepped = await advanceBitcoin(bitcoinOf(ports), current, signal, { resend: tip !== undefined && !lapsed(kept.record, tip) })
      // Once the bytes may have gone out, a missed read of the chain never ends the leg: coins may be locked in it, and the refund height decides.
      if (stepped.phase === 'failed') {
        // Except when a block holds a transaction that spends a coin of the lockup: it can never be mined, no coin is locked to the swap, and the swap is let go.
        if (stepped.failure === SUPERSEDED_FAILURE) { deps.swaps.settle(kept.record.id); return stepped }
        return current.phase === 'signed' && !sendRecorded(current, graces) ? stepped : current
      }
      locked = stepped.phase === 'done'
      current = locked ? { ...undelivered(stepped), phase: 'confirming' } : stepped
      if (!locked) return current
    }

    // Boltz is asked whether it paid; the chain is what it is believed by. A service that cannot answer leaves only the chain.
    const word = await statusOf(ports, kept.record.id, signal)
    const lookAtChain = due || word === undefined || word === null || PAID_WORDS.has(word)
    if (lookAtChain) {
      const spend = await spendOf(ports, kept, lockup, signal).catch(() => undefined)
      if (spend?.kind === 'claim') return claimed(current, kept, spend.preimage)
    }
    // The lockup is locked here, so the way back opens at the height even when the chain could not be read: the refund asks the chain again before it asks for a signature.
    // A lockup the node holds in no block stays watched: a block that has it opens the refund, and bytes dropped meanwhile are not left with a refund due.
    return due && !unmined ? { ...current, phase: 'refund-pending', refundAfterBlock: kept.record.timeoutBlockHeight } : current
  }

  /**
   * A lockup of which a send was recorded, at the refund height, that neither the node nor the swap address shows. Nothing is sent: the invoice lapsed
   * before the height, so a late lockup would lock coins for nothing. The leg keeps being read at every step, so a block that has the lockup late takes it on to
   * its refund. It is ended at once, and its swap let go, only when a block holds a transaction that spends a coin of the lockup, and is given up
   * `MEMPOOL_GIVE_UP_MS` after the later of its last send and the last time a read found it, never inside the grace of a send. The swap is not settled at that give-up:
   * its record stays kept, and `watch` reads the chain for it from then on.
   */
  async function lockupGone (current: LegState, kept: Kept, ports: BoltzPorts, signal: AbortSignal): Promise<LegState> {
    const ended = await unshownSend(bitcoinOf(ports), current, signal)
    if (ended.phase !== 'failed') return ended
    if (ended.failure === SUPERSEDED_FAILURE) { deps.swaps.settle(kept.record.id); return ended }
    return failed(current, WATCHED_LOCKUP_FAILURE)
  }

  /**
   * A lockup signed and never sent, once the site stops accepting the payment: given up and its swap let go when nothing of it was ever sent and the node does not
   * know the bytes (no coin is locked to a swap whose lockup the network never saw); as it is when the node knows them; undefined when that cannot be read. A
   * lockup of which a send was recorded is never given up, whatever the node says: it waits, sending nothing, until the node shows it or the refund height, where
   * the leg goes on to the steps that decide, and its swap is not settled.
   */
  async function abandon (state: LegState, signal: AbortSignal): Promise<LegState | undefined> {
    if (state.phase === 'signed' && sendRecorded(state, graces)) return await abandonRecorded(state, signal)
    const gone = await abandonBitcoin(bitcoinOf(deps.portsFor(state.payer)), state, signal)
    if (state.phase === 'signed' && gone?.phase === 'failed') {
      const kept = keptAt(state.expected.to)
      if (kept !== null) deps.swaps.settle(kept.record.id)
    }
    return gone
  }

  async function abandonRecorded (state: LegState, signal: AbortSignal): Promise<LegState | undefined> {
    const ports = deps.portsFor(state.payer)
    const seen = await ports.btc.confirmations(state.txid, signal).catch(() => undefined)
    if (seen === undefined) return undefined
    if (seen !== null) return state
    const kept = keptAt(state.expected.to)
    if (kept !== null && await supersededSend(bitcoinOf(ports), state, signal) === true) {
      deps.swaps.settle(kept.record.id)
      return failed(state, SUPERSEDED_FAILURE)
    }
    const tip = kept === null ? undefined : await ports.chain.tip(signal).catch(() => undefined)
    return kept !== null && tip !== undefined && tip >= kept.record.timeoutBlockHeight ? state : undefined
  }

  /** Whether a block holds transaction `txid`: the node counts a confirmation for it, or the swap address lists it with the height of a block. */
  async function inBlock (ports: BoltzPorts, txid: string, address: string, signal: AbortSignal): Promise<boolean> {
    const seen = await ports.btc.confirmations(txid, signal).catch(() => undefined)
    if (seen !== undefined && seen !== null && seen >= BITCOIN_CONFIRMATIONS) return true
    const touch = (await ports.chain.history(address, signal).catch(() => undefined))?.find((entry) => entry.txid === txid)
    return touch !== undefined && touch.height !== null
  }

  /**
   * One read of the chain for a lockup that was given up and whose swap is kept, with no limit on the time since. The refund height has been reached and the
   * coins are unspent at the swap address, held by a block: the leg is `refund-pending`, and the refund the runner then runs signs the script-path refund to the person's
   * own fresh address, after the person confirms it (this asks for no signature itself). The chain shows the coins claimed for the invoice, taken back by this wallet's
   * refund (in a block), or spent some other way: the leg ends as that and the swap is settled, so nothing reads the chain for it again. Anything else, a coin no block holds
   * yet or a read that failed, leaves the leg as it is for the next read.
   */
  async function watch (state: LegState, signal: AbortSignal): Promise<LegState> {
    if (!isWatchedLockup(state)) return state
    const kept = keptAt(state.expected.to)
    const lockup = kept === null ? null : lockupOf(state, kept)
    if (kept === null || lockup === null || kept.record.settledAt !== undefined) return state
    const say = (what: string): void => { log(`[payments] watch of swap ${kept.record.id} (address ${kept.record.address}, lockup ${lockup.txid}, refund height ${String(kept.record.timeoutBlockHeight)}): ${what}`) }
    const ports = deps.portsFor(state.payer)
    const { failure: _given, ...open } = state
    const tip = await ports.chain.tip(signal).catch(() => undefined)
    if (tip === undefined) { say('the height of the chain could not be read'); return state }
    if (tip < kept.record.timeoutBlockHeight) { say(`the chain is at ${String(tip)}, the refund is not due`); return state }
    const coins = await ports.chain.unspent(kept.record.address, signal).catch(() => undefined)
    if (coins === undefined) { say('the coins at the swap address could not be read'); return state }
    if (coins.some((coin) => coin.txid === lockup.txid && coin.index === lockup.vout && BigInt(coin.sats) === lockup.sats)) {
      if (!await inBlock(ports, lockup.txid, kept.record.address, signal)) { say('the lockup is at the swap address and no block holds it yet'); return state }
      say('a block holds the lockup and it is unspent: its refund is due')
      return { ...open, phase: 'refund-pending', refundAfterBlock: kept.record.timeoutBlockHeight }
    }
    // Not unspent: either the chain never had the lockup, or something spent it.
    const listed = await ports.chain.history(kept.record.address, signal).catch(() => undefined)
    if (listed === undefined || !listed.some((entry) => entry.txid === lockup.txid)) { say('the lockup is not on the chain'); return state }
    const spend = await spendOf(ports, kept, lockup, signal).catch(() => undefined)
    if (spend === undefined || spend.kind === 'none') { say('the lockup is listed and nothing shows it unspent or spent'); return state }
    if (spend.kind === 'claim') { say('the service claimed the lockup with the preimage of the invoice'); return claimed(open, kept, spend.preimage) }
    if (spend.kind === 'refund') {
      const mined = await ports.btc.confirmations(spend.txid, signal).catch(() => null)
      if (mined === null || mined < BITCOIN_CONFIRMATIONS) { say('a refund spends the lockup and no block holds it yet'); return state }
      deps.swaps.settle(kept.record.id)
      say('a block holds a refund of this wallet\'s: the coins are back')
      return failed(open, LOCKUP_REFUNDED_FAILURE)
    }
    deps.swaps.settle(kept.record.id)
    say('the lockup was spent in a way that is neither the claim nor the refund: the watch ends')
    return failed(open, LOCKUP_SPENT_ELSEWHERE_FAILURE)
  }

  /**
   * A fresh address of the person's own for the refund of `record`, kept with the swap before it is returned, or the words of why there is none: the wallet
   * gave none in time, gave one that cannot be used, or the store could not keep it. The caller pays the address the wallet pays from then, which the
   * wallet proves is the person's own like any other, so a refund is never lost for want of an address.
   */
  async function freshPayee (record: KeptSwap, signal: AbortSignal): Promise<RefundAddress | string> {
    if (deps.refundAddress === undefined) return 'the executor has no wallet to ask'
    if (signal.aborted) throw unavailable('the refund was stopped')
    let taken = unrecorded.get(record.id)
    if (taken === undefined) {
      const timer = AbortSignal.timeout(deps.refundAddressMs ?? REFUND_ADDRESS_MS)
      const stop = AbortSignal.any([signal, timer])
      const gone = new Promise<never>((_resolve, reject) => { stop.addEventListener('abort', () => { reject(new Error(timer.aborted ? 'the wallet did not answer in time' : 'the refund was stopped')) }, { once: true }) })
      let answer: FreshRefund
      try {
        answer = await Promise.race([deps.refundAddress((candidate) => refundAddressFits(candidate.address, candidate.path, deps.network) ? undefined : 'the wallet gave an address that cannot be used', stop), gone])
      } catch (error) {
        if (signal.aborted) throw unavailable('the refund was stopped')
        return `the wallet could not be asked (${error instanceof Error ? error.message : String(error)})`
      }
      if (!answer.ok) return answer.reason
      taken = { address: answer.address, path: answer.path }
    }
    try {
      deps.swaps.update(record.id, { refundAddress: taken.address, refundAddressPath: taken.path })
    } catch (error) {
      unrecorded.set(record.id, taken)
      return `the address could not be kept with the swap (${error instanceof Error ? error.message : String(error)})`
    }
    unrecorded.delete(record.id)
    return taken
  }

  async function refund (state: LegState, payer: Payer, signal: AbortSignal): Promise<LegState> {
    if (state.phase !== 'refund-pending') return refuse('this leg has no refund due')
    const kept = keptAt(state.expected.to)
    if (kept === null) return refuse('the swap for this payment is not kept, or is not consistent')
    const lockup = lockupOf(state, kept)
    if (lockup === null) return refuse('the signed lockup is not the kept swap\'s')
    const ports = deps.portsFor(state.payer)
    const { record, rebuilt } = kept

    const tip = await read(async () => await ports.chain.tip(signal), 'the Bitcoin node could not tell the height of the chain')
    if (tip < record.timeoutBlockHeight) throw unavailable('the refund height has not been reached')

    // The address the wallet pays from for the payer: the one that funded the lockup, unless the person's choice of Account or list has moved since. The wallet
    // proves any payee is the person's own, this one as a fresh one, and only this one without a path to name.
    const payingAddress = async (): Promise<string> => await ports.btc.address(payer, signal).catch((error: unknown) => { throw error instanceof LegError ? error : unavailable('the wallet could not give the address to pay the refund to') })
    // A record that holds an address pays it. One that holds none and has signed bytes behind it signed them to the paying address, for a fresh
    // address is kept before anything is signed to it; without a fresh address to ask for, the refund pays the paying address too.
    const held = signedRefunds.get(lockup.txid) ?? (state.refundHex === undefined ? undefined : hexToBytes(state.refundHex))
    let to = record.refundAddress ?? (held !== undefined || deps.refundAddress === undefined ? await payingAddress() : undefined)
    let path = record.refundAddressPath
    let payee = to === undefined ? null : decodeAddress(to)
    if (to !== undefined && payee === null) return refuse('the address the refund goes to cannot be read')
    const fits = (made: ReturnType<typeof readSpendingTransaction>, script: Uint8Array): made is NonNullable<typeof made> => {
      const only = made?.inputs.length === 1 ? made.inputs[0] : undefined
      const output = made?.outputs.length === 1 ? made.outputs[0] : undefined
      return made !== null && only !== undefined && output !== undefined && only.txid === lockup.txid && only.index === lockup.vout && only.sequence === REFUND_SEQUENCE &&
        made.lockTime === record.timeoutBlockHeight && sameBytes(output.script, script) && output.amount < lockup.sats &&
        classifySpend(made, { txid: lockup.txid, index: lockup.vout }, rebuilt.claimLeaf, rebuilt.refundLeaf)?.kind === 'refund'
    }
    // Signed bytes a leg holds came back from a file: they are used only when they are still the refund this lockup, record and payee give.
    let raw = held !== undefined && payee !== null && fits(readSpendingTransaction(held), payee.script) ? held : undefined
    if (raw === undefined) {
      // Right before the signature: the lockup is still there, with the value the record says, and nothing has spent it. The coin list is a check, not a gate:
      // a swap address crowded with coins cannot be listed, and a refund of a coin that is spent cannot confirm, so what spent the lockup is looked for and nothing shown lets the signature go on.
      const coins = await ports.chain.unspent(record.address, signal).catch(() => null)
      if (coins?.some((coin) => coin.txid === lockup.txid && coin.index === lockup.vout && BigInt(coin.sats) === lockup.sats) !== true) {
        const spend = coins === null
          ? await spendOf(ports, kept, lockup, signal).catch(() => undefined)
          : await read(async () => await spendOf(ports, kept, lockup, signal), 'the Bitcoin node could not show what spent the lockup')
        if (spend?.kind === 'refund') {
          // Taken back by a refund of this wallet's: over only once a block has it.
          const mined = await ports.btc.confirmations(spend.txid, signal).catch(() => null)
          if (mined === null || mined < BITCOIN_CONFIRMATIONS) throw unavailable('the refund is not in a block yet')
          deps.swaps.settle(record.id)
          return { ...state, phase: 'refunded' }
        }
        if (spend?.kind === 'claim') return claimed(state, kept, spend.preimage)
        if (coins !== null || (spend !== undefined && spend.kind !== 'none')) throw unavailable('the lockup cannot be seen on the chain')
      }
      // The refund is signed with the key the swap was made with: another main Account would sign a refund the swap's script does not accept.
      const key = await ports.sign.refundKey(record.refundIndex, payer, signal).catch((error: unknown) => { throw error instanceof LegError ? error : unavailable('the wallet could not give the refund key') })
      if (bytesToHex(key) !== record.refundPublicKey) throw new RefundAccountError(record.account)
      // The address is chosen here, once the refund is going to be signed: a swap that was claimed, or whose lockup never confirmed, has taken no index of the wallet's.
      if (to === undefined) {
        const taken = await freshPayee(record, signal)
        if (typeof taken === 'string') {
          try {
            to = await payingAddress()
          } catch (error) {
            log(`[payments] the refund of swap ${record.id} was to go to a new address of the person's own and could not (${taken}); the address to pay instead could not be read either, so nothing was signed`)
            throw error
          }
          const where = to === state.from ? `${to}, the address that funded the lockup` : `${to}, the address the wallet pays from now and not ${state.from}, the one that funded the lockup`
          log(`[payments] the refund of swap ${record.id} goes to ${where}, not to a new address of the person's own: ${taken}`)
        } else {
          to = taken.address
          path = taken.path
        }
        payee = decodeAddress(to)
      }
      if (payee === null) return refuse('the address the refund goes to cannot be read')
      const estimate = await ports.btc.feeRate(signal).catch(() => null)
      const rate = estimate === null || !(estimate >= 1) ? FALLBACK_REFUND_RATE : Math.min(estimate, MAX_REFUND_FEE_RATE)
      const built = buildSwapRefund(rebuilt.tree, rebuilt.outputKey, lockup, payee.script, rate)
      if (!built.ok) return refuse('the refund cannot be built from the kept swap')
      const signed = await ports.sign.refund(built.psbt, record.refundIndex, payer, signal, path)
      const made = readSpendingTransaction(signed)
      if (!fits(made, payee.script) || made.outputs[0]?.amount !== lockup.sats - built.feeSats) throw new LegError('refused', 'the wallet returned something other than the refund that was asked for')
      raw = signed
      signedRefunds.set(lockup.txid, signed)
    }

    const refundId = readSpendingTransaction(raw)?.txid
    if (refundId === undefined) throw unavailable('the refund cannot be read')
    try {
      await ports.btc.send(raw, signal)
    } catch {
      // The node may already hold these bytes; whether it does is what decides.
    }
    const confirmations = await ports.btc.confirmations(refundId, signal).catch(() => null)
    if (confirmations !== null && confirmations >= BITCOIN_CONFIRMATIONS) {
      signedRefunds.delete(lockup.txid)
      deps.swaps.settle(record.id)
      const { refundHex: _held, ...rest } = state
      return { ...rest, phase: 'refunded' }
    }
    if (confirmations === null && state.refundHex !== undefined) {
      // Held bytes the node no longer knows: a claim that won the lockup ends the refund, anything else is sent again.
      const spend = await spendOf(ports, kept, lockup, signal).catch(() => undefined)
      if (spend?.kind === 'claim') return claimed(state, kept, spend.preimage)
    }
    if (confirmations === null) {
      // Bytes signed while the lists were unreadable: an earlier refund of this wallet's under another id, mined, ends the leg.
      const spend = await spendOf(ports, kept, lockup, signal).catch(() => undefined)
      if (spend?.kind === 'refund' && spend.txid !== refundId) {
        const mined = await ports.btc.confirmations(spend.txid, signal).catch(() => null)
        if (mined !== null && mined >= BITCOIN_CONFIRMATIONS) {
          signedRefunds.delete(lockup.txid)
          deps.swaps.settle(record.id)
          const { refundHex: _held, ...rest } = state
          return { ...rest, phase: 'refunded' }
        }
      }
    }
    // A refund the network has not mined yet can still be dropped or replaced: the leg stays due, holding the signed bytes, and they are sent again until a block has them.
    return { ...state, refundHex: bytesToHex(raw) }
  }

  return {
    id: BOLTZ_EXECUTOR_ID,
    start,
    advance,
    adopt: (state) => { if (state.executor === BOLTZ_EXECUTOR_ID) unresolved.track(state, sendRecorded(state, graces)) },
    release: (state) => { if (state.executor === BOLTZ_EXECUTOR_ID) unresolved.forget(state.txid) },
    abandon,
    refund,
    watch
  }
}
