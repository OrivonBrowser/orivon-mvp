// Where a lock stands, read from the person's own Bitcoin nodes, and the refund that takes it back. Nothing Boltz says ends a leg: its word only says when to look at
// the chain, and a payment is over only when the claim on chain shows the preimage of the invoice. Nothing here holds a key or sends: a refund is a PSBT the browser
// has the person sign.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { decodeAddress } from '../../coin-lib/btc/btc-address.js'
import { readSpendingTransaction } from '../../coin-lib/btc/swap-spend.js'
import type { Lock } from './keep.js'
import { buildSwapRefund, MAX_REFUND_FEE_RATE } from './refund.js'
import type { Lockup } from './refund.js'
import { classifySpend, spendIsSigned } from './spend.js'

/** What a refund pays per virtual byte when the rate given is not one: a refund waits for no estimator. *Provisional*: the fee rates a real node answers when a refund is due settle it. */
export const FALLBACK_REFUND_RATE = 10
/** The words of the service that say the invoice is paid; the leg ends only when the preimage is on chain too. */
export const PAID_WORDS: ReadonlySet<string> = new Set(['invoice.paid', 'transaction.claim.pending', 'transaction.claimed'])
/** After a status the service could not answer, it is not asked for this long, doubling each failure up to the ceiling. */
export const STATUS_BACKOFF_MS = 60_000
export const STATUS_BACKOFF_CEILING_MS = 900_000
/** The transactions of the swap address read when looking for what spent the lockup. */
const MAX_SPENDS_READ = 8
/** A transaction is in a block at this many confirmations. */
const CONFIRMED = 1

export const SPENT_ELSEWHERE_WORDS = 'The coins were spent another way than the payment or your refund. Look in your wallet, and ask Boltz if the payee was not paid.'

/** The reads of the person's Bitcoin nodes a swap needs. Each throws when no node answers. */
export interface ChainReads {
  tip: () => Promise<number>
  /** The unspent outputs of `address`, confirmed or in the mempool. */
  unspent: (address: string) => Promise<readonly { readonly txid: string, readonly index: number, readonly sats: number }[]>
  /** The transactions that touched `address`, each with its net change (negative for one that spent from it) and the height of its block, or null. */
  history: (address: string) => Promise<readonly { readonly txid: string, readonly sats: number, readonly height: number | null }[]>
  /** A transaction's bytes and confirmations, or null while the node does not know it. */
  transaction: (txid: string) => Promise<{ readonly raw: Uint8Array, readonly confirmations: number } | null>
}

export interface FollowDeps {
  readonly chain: ChainReads
  /** Boltz's word for where swap `id` is, or null when it does not know it. Throws when it cannot answer. */
  readonly swapStatus: (id: string) => Promise<string | null>
  readonly now: () => number
  /** Kept between calls, so that a service that cannot answer is not asked at every read. */
  readonly skips: Map<string, { readonly failures: number, readonly until: number }>
}

export type Standing =
  | { readonly state: 'waiting', readonly words: string }
  | { readonly state: 'step', readonly words: string }
  | { readonly state: 'sent', readonly proof: string, readonly delivered: string }
  | { readonly state: 'returned' }
  | { readonly state: 'failed', readonly words: string }

type Spend =
  | { readonly kind: 'claim', readonly preimage: Uint8Array, readonly txid: string }
  | { readonly kind: 'refund' | 'other', readonly txid: string }
  | { readonly kind: 'none' }

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** The output of the deposit that locks the coins: from the deposit's own bytes, or from the swap address's list when the node has none. */
async function lockupOf (chain: ChainReads, lock: Lock, txid: string): Promise<Lockup | null> {
  const found = await chain.transaction(txid).catch(() => null)
  const made = found === null ? null : readSpendingTransaction(found.raw)
  const amount = BigInt(lock.lock)
  if (made !== null && made.txid === txid) {
    const vout = made.outputs.findIndex((output) => sameBytes(output.script, lock.outputScript) && output.amount === amount)
    return vout === -1 ? null : { txid, vout, sats: amount }
  }
  const coin = (await chain.unspent(lock.address).catch(() => [])).find((each) => each.txid === txid && each.sats === lock.lock)
  return coin === undefined ? null : { txid, vout: coin.index, sats: amount }
}

/** Whether the node counts a confirmation for `txid`, or the swap address lists it with the height of a block. */
async function inBlock (chain: ChainReads, lock: Lock, txid: string): Promise<boolean> {
  const seen = await chain.transaction(txid).catch(() => null)
  if (seen !== null && seen.confirmations >= CONFIRMED) return true
  const touch = (await chain.history(lock.address).catch(() => [])).find((entry) => entry.txid === txid)
  return touch !== undefined && touch.height !== null
}

/**
 * What spent the lockup, as far as the chain shows: a claim that shows the invoice's preimage, or a spend the lockup's keys signed. Anything else is a node's word alone,
 * since no block takes it, and is passed over. Throws when the chain cannot be read.
 */
async function spendOf (chain: ChainReads, lock: Lock, lockup: Lockup): Promise<Spend> {
  const outpoint = { txid: lockup.txid, index: lockup.vout }
  const ids = await chain.history(lock.address)
  // Only a transaction that spent from the address can be the claim or the refund: payments to a public address cannot push it out of the bound.
  for (const { txid: id } of ids.filter((candidate) => candidate.txid !== lockup.txid && candidate.sats < 0).slice(0, MAX_SPENDS_READ)) {
    const found = await chain.transaction(id)
    const tx = found === null ? null : readSpendingTransaction(found.raw)
    // The bytes must be the transaction asked for: a node that answers with another one is not believed.
    if (tx === null || tx.txid !== id) continue
    const spend = classifySpend(tx, outpoint, lock.claimLeaf, lock.refundLeaf)
    if (spend === null) continue
    if (spend.kind === 'claim') {
      if (sameBytes(sha256(spend.preimage), lock.paymentHash)) return { kind: 'claim', preimage: spend.preimage, txid: id }
    } else if (found !== null && spendIsSigned(found.raw, spend.kind, lockup.sats, lock)) return { kind: spend.kind, txid: id }
  }
  return { kind: 'none' }
}

/** Boltz's word for the swap, undefined when it could not be asked or is not asked just now. */
async function wordOf (deps: FollowDeps, id: string): Promise<string | null | undefined> {
  const skip = deps.skips.get(id)
  if (skip !== undefined && deps.now() < skip.until) return undefined
  try {
    const word = await deps.swapStatus(id)
    deps.skips.delete(id)
    return word
  } catch {
    const failures = (skip?.failures ?? 0) + 1
    deps.skips.set(id, { failures, until: deps.now() + Math.min(STATUS_BACKOFF_MS * 2 ** (failures - 1), STATUS_BACKOFF_CEILING_MS) })
    return undefined
  }
}

const waiting = (lock: Lock): Standing => ({ state: 'waiting', words: `The coins can be taken back from block ${String(lock.height)} if the payment is not made.` })

/** Where the lock that deposit `txid` made stands. A read that fails leaves the leg waiting: nothing is ended by a node's silence. */
export async function follow (deps: FollowDeps, lock: Lock, txid: string): Promise<Standing> {
  const { chain } = deps
  const lockup = await lockupOf(chain, lock, txid)
  if (lockup === null) return waiting(lock)
  const tip = await chain.tip().catch(() => undefined)
  const due = tip !== undefined && tip >= lock.height
  // From the height on, the chain alone says what is due: a service that does not answer must not hold the coins back.
  const word = due ? undefined : await wordOf(deps, lock.id)
  if (due || word === undefined || word === null || PAID_WORDS.has(word)) {
    const spend = await spendOf(chain, lock, lockup).catch(() => undefined)
    if (spend?.kind === 'claim') return { state: 'sent', proof: bytesToHex(spend.preimage), delivered: String(lock.sats) }
    // Any other spend ends the leg only once a block has it: until then the coins may yet be taken back.
    if (spend !== undefined && spend.kind !== 'none') {
      if (await inBlock(chain, lock, spend.txid)) return spend.kind === 'refund' ? { state: 'returned' } : { state: 'failed', words: SPENT_ELSEWHERE_WORDS }
      return waiting(lock)
    }
  }
  if (!due || !await inBlock(chain, lock, txid)) return waiting(lock)
  return { state: 'step', words: 'The payment was not made. You can take your coins back.' }
}

/** The refund of the lock that deposit `txid` made, to `address` at `feeRate` satoshis per virtual byte, as a PSBT. Throws when it cannot be built now. */
export async function refundOf (chain: ChainReads, lock: Lock, txid: string, address: string, feeRate: number): Promise<Uint8Array> {
  const tip = await chain.tip()
  if (tip < lock.height) throw new Error('the refund height has not been reached')
  const lockup = await lockupOf(chain, lock, txid)
  if (lockup === null) throw new Error('the lockup cannot be seen on the chain')
  if (!await inBlock(chain, lock, txid)) throw new Error('no block holds the lockup yet')
  // Right before the signature: the lockup is still there and nothing has spent it. The coin list is a check, not a gate: a swap address crowded with coins cannot be
  // listed, and a refund of a coin that is spent cannot confirm, so what spent the lockup is looked for and nothing shown lets the refund go on.
  const coins = await chain.unspent(lock.address).catch(() => null)
  if (coins?.some((coin) => coin.txid === lockup.txid && coin.index === lockup.vout && coin.sats === lock.lock) !== true) {
    const spend = coins === null ? await spendOf(chain, lock, lockup).catch(() => undefined) : await spendOf(chain, lock, lockup)
    if (coins !== null || (spend !== undefined && spend.kind !== 'none')) throw new Error('the lockup is not there to be taken back')
  }
  const payee = decodeAddress(address)
  if (payee === null || payee.network !== lock.net) throw new Error('the address the refund goes to cannot be read')
  const rate = !(feeRate >= 1) ? FALLBACK_REFUND_RATE : Math.min(feeRate, MAX_REFUND_FEE_RATE)
  const built = buildSwapRefund(lock.tree, lock.outputKey, lockup, payee.script, rate)
  if (!built.ok) throw new Error('the refund cannot be built from the kept swap')
  return built.psbt
}
