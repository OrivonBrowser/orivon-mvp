// A swap an earlier version kept in core, read into what a leg of this package keeps. The earlier record stays where it was, in the profile's file of swaps: it is
// read here and never written or deleted. A leg whose lock cannot be told from that file stays as it is written and is tried again at the next start.
import { hex } from '@scure/base'
import { MAY_ARRIVE_FAILURE } from '../../../main/payments/executors/executor.js'
import type { PaymentCarry } from '../../../main/shipped-bundle/packet.js'
import { decodeBolt11 } from '../../../payments/bolt11.js'
import { decodeAddress, scriptKind } from '../../../wallet/btc/btc-address.js'
import { KIND_OF_PURPOSE, parseBtcPath } from '../../../wallet/btc/btc-paths.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { BOLTZ_PACKAGE, SWAP_DECLARATION_ID } from '../integration/declaration.js'
import { readKeep, writeKeep } from '../integration/keep.js'
import type { Lock, LockNetwork } from '../integration/keep.js'
import { LOCKUP_CONFIRMATION_SECONDS } from '../integration/swap-row.js'

export const EARLIER_PAYMENT_ID = 'builtin:boltz-swap'
export const EARLIER_EXECUTOR_ID = 'boltz-swap'
const EXECUTOR = 'facilitator-channel'
const ORIGIN = `https://${BOLTZ_PACKAGE}.orivon.eth`
const ID = `${ORIGIN}#${SWAP_DECLARATION_ID}`
/** The words an earlier version wrote on a watched lockup that had no code of its end. */
const WATCHED_WORDS = 'the coins were not on the chain three days after they were last seen; the swap is kept and watched, and the coins are taken back if they appear'
const MAX_ACCOUNT_CHARS = 120

type Json = Record<string, unknown>
const object = (value: unknown): Json | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : undefined
const text = (value: unknown, pattern: RegExp): value is string => typeof value === 'string' && pattern.test(value)
const whole = (value: unknown, min: number, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

interface Earlier {
  readonly lock: Lock
  readonly index: number
  readonly account?: string
  readonly expiresAt: number
  readonly payTo?: { readonly address: string, readonly path: string }
}

/** Whether `address` and `path` are a pair a refund can be paid to on `network`. */
function fits (address: string, path: string, network: LockNetwork): boolean {
  const decoded = decodeAddress(address)
  const parts = parseBtcPath(path)
  return decoded !== null && parts !== null && !decoded.legacy && decoded.network === network && parts.coin === (network === 'mainnet' ? 0 : 1) && scriptKind(decoded.script) === KIND_OF_PURPOSE[parts.purpose]
}

/** A record of the file of swaps, read only when its tree, keys and address are what its hash, keys and height give. */
function readRecord (value: unknown): Earlier | undefined {
  const record = object(value)
  if (record === undefined) return undefined
  const { id, network, invoice, paymentHash, invoiceSats, refundIndex, refundPublicKey, account, refundAddress, refundAddressPath, claimPublicKey, timeoutBlockHeight, expectedAmount, address } = record
  if (typeof id !== 'string' || (network !== 'mainnet' && network !== 'regtest') || typeof invoice !== 'string' || typeof paymentHash !== 'string' || typeof refundPublicKey !== 'string' || typeof claimPublicKey !== 'string' || typeof address !== 'string') return undefined
  if (!whole(refundIndex, 0, 0x7fffffff) || !whole(timeoutBlockHeight, 1, 499_999_999) || !whole(expectedAmount, 1, Number.MAX_SAFE_INTEGER) || !whole(invoiceSats, 1, Number.MAX_SAFE_INTEGER)) return undefined
  const lock = readKeep(writeKeep({ net: network, id, hash: paymentHash, claim: claimPublicKey, refund: refundPublicKey, height: timeoutBlockHeight, lock: expectedAmount, sats: invoiceSats, address }))
  if (lock === null) return undefined
  const same = record['claimLeaf'] === hex.encode(lock.claimLeaf) && record['refundLeaf'] === hex.encode(lock.refundLeaf) && record['outputKey'] === hex.encode(lock.outputKey) && record['internalKey'] === hex.encode(lock.tree.internalKey) && record['merkleRoot'] === hex.encode(lock.merkleRoot)
  if (!same) return undefined
  let expiresAt: number
  try { expiresAt = decodeBolt11(invoice).expiresAt * 1000 } catch { return undefined }
  if ((refundAddress === undefined) !== (refundAddressPath === undefined)) return undefined
  let payTo: Earlier['payTo']
  if (refundAddress !== undefined) {
    if (typeof refundAddress !== 'string' || typeof refundAddressPath !== 'string' || !fits(refundAddress, refundAddressPath, network)) return undefined
    payTo = { address: refundAddress, path: refundAddressPath }
  }
  const named = typeof account === 'string' && account !== '' && account.length <= MAX_ACCOUNT_CHARS ? account : undefined
  return { lock, index: refundIndex, expiresAt, ...(named === undefined ? {} : { account: named }), ...(payTo === undefined ? {} : { payTo }) }
}

/** The one record of the file that locks to `address`, undefined when the file does not read or holds none, or more than one. */
function recordFor (file: string | undefined, address: unknown): Earlier | undefined {
  if (file === undefined || typeof address !== 'string') return undefined
  let parsed: unknown
  try { parsed = JSON.parse(file) } catch { return undefined }
  const body = object(parsed)
  if (body === undefined || (body['version'] !== 1 && body['version'] !== 2) || !Array.isArray(body['swaps'])) return undefined
  const found = body['swaps'].filter((each) => object(each)?.['address'] === address)
  return found.length === 1 ? readRecord(found[0]) : undefined
}

function carried (held: Json, earlier: Earlier): Json | 'wait' {
  const { refundHex, ...rest } = held
  const next: Json = {
    ...rest,
    executor: EXECUTOR,
    // What the leg pays is the invoice, known by its payment hash: the earlier version kept the lockup here, which is the deposit's and is in the note.
    expected: { kind: 'bitcoin', to: earlier.lock.hash, amount: String(earlier.lock.sats) },
    keep: writeKeep(earlier.lock),
    key: { index: earlier.index, publicKey: earlier.lock.refund, ...(earlier.account === undefined ? {} : { account: earlier.account }) },
    // Bytes not yet sent, or to be sent again, are not sent once the invoice could no longer be paid before it lapses.
    sendBy: earlier.expiresAt - LOCKUP_CONFIRMATION_SECONDS * 1000,
    ...(earlier.payTo === undefined ? {} : { payTo: earlier.payTo })
  }
  if (refundHex !== undefined) {
    const signed = text(refundHex, /^(?:[0-9a-f]{2})+$/) ? readSpendingTransaction(hex.decode(refundHex)) : null
    if (signed === null) return 'wait'
    next['step'] = { hex: refundHex, txid: signed.txid, ends: 'returned' }
  }
  // A lockup given up as never shown is, for the browser, a send that may still arrive: read with no end, and followed once a node has it.
  if (held['ending'] === 'watched-lockup' || (held['ending'] === undefined && held['failure'] === WATCHED_WORDS)) {
    next['ending'] = 'may-arrive'
    next['failure'] = MAY_ARRIVE_FAILURE
  }
  return next
}

function carry (leg: Record<string, unknown>, beside: string | undefined): Record<string, unknown> | 'wait' {
  const quoted = object(leg['leg'])
  if (quoted === undefined || quoted['facilitator'] !== EARLIER_PAYMENT_ID) return leg
  const renamed: Json = { ...leg, leg: { ...quoted, facilitator: ID, provider: ORIGIN } }
  const held = object(leg['held'])
  if (held === undefined) {
    // Nothing is signed: the leg is quoted and prepared again, by the page.
    if (leg['state'] !== 'quoted' && leg['state'] !== 'awaiting-signature') return renamed
    const { prepared: _prepared, ...again } = renamed
    return { ...again, state: 'quoted' }
  }
  if (held['executor'] !== EARLIER_EXECUTOR_ID) return leg
  const watched = held['ending'] === 'watched-lockup' || (held['ending'] === undefined && held['failure'] === WATCHED_WORDS)
  // A leg that ended has nothing left to read.
  if (!watched && (leg['state'] === 'done' || leg['state'] === 'failed' || leg['state'] === 'refunded')) return { ...renamed, held: { ...held, executor: EXECUTOR } }
  const earlier = recordFor(beside, object(held['expected'])?.['to'])
  if (earlier === undefined) return 'wait'
  const next = carried(held, earlier)
  return next === 'wait' ? 'wait' : { ...renamed, held: next }
}

/** The carry of the swaps of an earlier version. */
export const BOLTZ_PAYMENT_CARRY: PaymentCarry = {
  payment: EARLIER_PAYMENT_ID,
  declaration: SWAP_DECLARATION_ID,
  executor: EARLIER_EXECUTOR_ID,
  beside: 'payments/boltz-swaps.json',
  leg: carry
}
