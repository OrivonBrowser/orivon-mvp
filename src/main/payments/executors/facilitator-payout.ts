// What a receipt must show for a payout a facilitator names to count for one leg. A busy payee is paid by the same contracts for other
// payers all day, so a Transfer of the output token to the destination proves nothing about whose deposit it answers: the payout counts
// only when it carries the id of the person's own deposit, as a third-party facilitator ties a payout to the deposit it pays for. A quote
// that named contracts is paid by one of them; one that named none, as a Bitcoin deposit's, by anyone, and then the id counts only in the
// input of the payout, since any contract can write a log. What `status` answers is read here too, and only as far as these shapes allow.

import { BITCOIN_CODE } from '../../../payments/assets.js'
import { readText } from '../../../payments/check-quote.js'
import { settledAt } from '../../../standards/coins/index.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { TRANSFER_TOPIC } from '../../../trust/payment-pins.js'
import { failed, undelivered } from './executor.js'
import type { LegState } from './executor.js'
import type { EthLog, EthPort, EthReceipt, PaymentPorts } from './ports.js'

const WORD = /^0x[0-9a-fA-F]{64}$/
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The Transfer events of `token` to `to` in the logs, by their position; with `senders`, only those sent by one of them. */
export function transfersTo (logs: readonly EthLog[], token: string, to: string, senders?: readonly string[]): ReadonlyArray<{ readonly at: number, readonly amount: bigint }> {
  const found: Array<{ readonly at: number, readonly amount: bigint }> = []
  for (const [at, log] of logs.entries()) {
    if (log.removed === true || !sameAddress(log.address, token) || log.topics.length !== 3 || log.data.length !== 32) continue
    const [topic, sender, recipient] = log.topics
    if (topic?.toLowerCase() !== TRANSFER_TOPIC || recipient === undefined || !WORD.test(recipient)) continue
    if (recipient.slice(2, 26) !== '0'.repeat(24) || !sameAddress(`0x${recipient.slice(26)}`, to)) continue
    if (senders !== undefined) {
      if (sender === undefined || !WORD.test(sender) || sender.slice(2, 26) !== '0'.repeat(24) || !senders.some((named) => sameAddress(named, `0x${sender.slice(26)}`))) continue
    }
    found.push({ at, amount: BigInt(`0x${bytesToHex(log.data)}`) })
  }
  return found
}

/** Whether `needle` appears whole among the bytes of `haystack`. */
export function containsBytes (haystack: Uint8Array, needle: Uint8Array): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (let at = 0; at <= haystack.length - needle.length; at++) {
    if (needle.every((byte, offset) => haystack[at + offset] === byte)) return true
  }
  return false
}

/**
 * Whether a log written by one of the contracts the quote named carries `deposit`, the id of the person's transaction, whole in a topic or
 * in its data. The output token's own events and any other contract's are not the facilitator's word.
 */
export function logsCarry (logs: readonly EthLog[], emitters: readonly string[], deposit: Uint8Array): boolean {
  const topic = `0x${bytesToHex(deposit)}`
  return logs.some((log) => log.removed !== true && emitters.some((named) => sameAddress(named, log.address)) &&
    (log.topics.some((candidate) => candidate.toLowerCase() === topic) || containsBytes(log.data, deposit)))
}

/** The forms a payout may carry the deposit's id in: its 32 bytes, or its hexadecimal text in either case, without `0x`. */
export function depositForms (txid: string): readonly Uint8Array[] {
  const hex = txid.replace(/^0x/, '')
  const text = new TextEncoder()
  return [hexToBytes(hex), text.encode(hex.toLowerCase()), text.encode(hex.toUpperCase())]
}

/**
 * What a facilitator says of a leg whose deposit the browser sent. `sent` names a transaction for an Ether, Bitcoin or token payout and a
 * proof for an invoice. `step` asks for a later signature of the person's. An answer the browser cannot read is `waiting`, which moves nothing.
 */
export interface StatusAnswer {
  readonly state: 'waiting' | 'sent' | 'returned' | 'failed' | 'step'
  readonly transaction?: string
  readonly delivered?: bigint
  readonly proof?: string
  readonly words?: string
}

const STATES = ['waiting', 'sent', 'returned', 'failed', 'step'] as const
const TRANSACTION = /^(?:0x)?[0-9a-f]{64}$/
const PROOF = /^[0-9a-f]{64}$/
/** An invoice is kept by its payment hash, which is how a leg that pays one is told from a leg that pays an address: no address of a coin is 64 hexadecimal digits. */
const PAYMENT_HASH = /^[0-9a-f]{64}$/
const DELIVERED = /^\d{1,40}$/
const MAX_WORDS = 160
/** The marks that set a direction, ordinary in Hebrew and Arabic text; the record refuses them, so they are taken out. */
const DIRECTION_MARKS = /[\u200e\u200f]/g

/** The words as the stored record reads them (`readText`): words it could not read back would keep the whole state from being saved. */
function wordsOf (value: unknown): string | undefined {
  const words = typeof value === 'string' ? readText(value.replace(DIRECTION_MARKS, ''), MAX_WORDS) : undefined
  return words === '' ? undefined : words
}

export function readAnswer (raw: unknown): StatusAnswer {
  const fields = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const state = STATES.find((name) => name === fields['state']) ?? 'waiting'
  const lower = (value: unknown): string | undefined => typeof value === 'string' ? value.toLowerCase() : undefined
  const transaction = lower(fields['transaction'])
  const proof = lower(fields['proof'])
  const { delivered } = fields
  const words = wordsOf(fields['words'])
  return {
    state,
    ...(transaction !== undefined && TRANSACTION.test(transaction) ? { transaction } : {}),
    ...(typeof delivered === 'string' && DELIVERED.test(delivered) ? { delivered: BigInt(delivered) } : {}),
    ...(proof !== undefined && PROOF.test(proof) ? { proof } : {}),
    ...(words === undefined ? {} : { words })
  }
}

/** What judging a payout needs of the executor. */
export interface PayoutDeps {
  readonly portsFor: (origin: string) => PaymentPorts
  /** `status` of the facilitator for the person's transaction and the leg's `keep`, on behalf of the paying site; rejects when it cannot be asked. */
  readonly statusOf: (facilitator: string, origin: string, transaction: string, signal: AbortSignal, keep?: string) => Promise<unknown>
}

export type Payout =
  | { readonly outcome: 'paid', readonly amount: bigint, readonly ref?: string, readonly transaction?: string, readonly preimage?: string }
  | { readonly outcome: 'returned' }
  | { readonly outcome: 'waiting' | 'step' | 'failed', readonly words?: string }
const WAITING: Payout = { outcome: 'waiting' }

/**
 * Whether the payout carries the id of the person's deposit, as bytes or as its hexadecimal text: in a log a contract the quote named wrote,
 * or in the input of the transaction, which is read through the light client like the receipt and counts only when it checked it. Another
 * payer's transfer to the same payee carries neither, whichever contract sent it.
 */
async function carriesDeposit (eth: EthPort, chainId: number, named: EthReceipt, senders: readonly string[], deposit: string, signal: AbortSignal): Promise<boolean> {
  const forms = depositForms(deposit)
  if (forms.some((form) => logsCarry(named.logs, senders, form))) return true
  const sent = await eth.input(named.transactionHash, chainId, signal).catch(() => null)
  return sent !== null && sent.verified && sent.transactionHash.toLowerCase() === named.transactionHash.toLowerCase() && forms.some((form) => containsBytes(sent.input, form))
}

/** A transaction the facilitator names, when the chain shows it in a block and it went through, on the person's own nodes. */
async function inBlock (eth: EthPort, chainId: number, transaction: string, signal: AbortSignal): Promise<EthReceipt | undefined> {
  const named = await eth.receipt(transaction, chainId, signal).catch(() => null)
  return named === null || !named.verified || named.receipt.status !== 1 || named.receipt.transactionHash.toLowerCase() !== transaction ? undefined : named.receipt
}

/**
 * The token's Transfer to the destination that the named payout shows: another transaction than the person's, no earlier than it, carrying the deposit, sent by a contract the
 * quote named when it named any, and not already the payout of another leg. A block of Ethereum says nothing of when a Bitcoin deposit was made, but nobody knows the id of a
 * deposit before it is signed, so a payout that carries it came after.
 */
async function tokenPayout (eth: EthPort, claims: Set<string>, state: LegState, said: StatusAnswer, ownBlock: number, signal: AbortSignal): Promise<Payout> {
  const { token, to, amount, senders } = state.expected
  const transaction = said.transaction
  // A transaction the person signed for a leg is nobody's payout: what it moved is already counted as that leg's.
  if (token === undefined || transaction === undefined || transaction === state.txid || claims.has(transaction)) return WAITING
  // A busy payee receives other payers' payments of the same token, so one Transfer is not enough. A leg paid in Bitcoin has its payout on Ethereum mainnet.
  const chainId = state.chainId ?? 1
  const named = await inBlock(eth, chainId, transaction, signal)
  if (named === undefined || named.blockNumber < ownBlock) return WAITING
  const found = transfersTo(named.logs, token, to, senders).find((candidate) => candidate.amount >= BigInt(amount) && !claims.has(`${transaction}:${String(candidate.at)}`))
  if (found === undefined) return WAITING
  // Claimed before the input is read, so that another leg judged meanwhile does not take the same Transfer, and let go when this leg does not.
  const ref = `${transaction}:${String(found.at)}`
  claims.add(ref)
  let carried = false
  try {
    carried = await carriesDeposit(eth, chainId, named, senders ?? [], state.txid, signal)
  } finally {
    if (!carried) claims.delete(ref)
  }
  if (!carried) return WAITING
  return { outcome: 'paid', amount: found.amount, ref, transaction }
}

/** What the facilitator's `sent` means for an Ether, Bitcoin or invoice payout. */
async function sentPayout (ports: PaymentPorts, claims: ReadonlySet<string>, state: LegState, said: StatusAnswer, ownBlock: number, signal: AbortSignal): Promise<Payout> {
  const { to, amount, kind } = state.expected
  const least = BigInt(amount)
  // An invoice's proof is checked here: only the preimage of its payment hash says it was paid.
  if (kind === 'bitcoin' && PAYMENT_HASH.test(to)) return said.proof === undefined || bytesToHex(sha256(hexToBytes(said.proof))) !== to ? WAITING : { outcome: 'paid', amount: least, preimage: said.proof }
  const { transaction, delivered } = said
  if (transaction === undefined || delivered === undefined || delivered < least) return WAITING
  if (kind === 'ether') {
    // A swap may pay in the leg's own transaction; another leg's pays nobody here.
    if (transaction !== state.txid && claims.has(transaction)) return WAITING
    const named = await inBlock(ports.eth, state.chainId ?? 1, transaction, signal)
    return named === undefined || named.blockNumber < ownBlock ? WAITING : { outcome: 'paid', amount: delivered, transaction }
  }
  const confirmations = await ports.btc.confirmations(transaction, signal).catch((): null => null)
  return confirmations === null || !settledAt(BITCOIN_CODE, confirmations) ? WAITING : { outcome: 'paid', amount: delivered, transaction }
}

/** What is shown of the payout once the person's own transaction is in the block `ownBlock` (0 for a Bitcoin deposit, which is on another chain than a token or Ether payout). */
export async function payout (deps: PayoutDeps, claims: Set<string>, facilitator: string, state: LegState, ownBlock: number, signal: AbortSignal): Promise<Payout> {
  const ports = deps.portsFor(state.payer)
  const said = readAnswer(await deps.statusOf(facilitator, state.payer, state.txid, signal, state.keep).catch(() => undefined))
  const words = said.words === undefined ? {} : { words: said.words }
  if (said.state === 'returned') return { outcome: 'returned' }
  if (said.state === 'failed') return { outcome: 'failed', ...words }
  // A step is taken with the leg's key and from its note: a leg that lacks either can take none, so it goes on being followed as one that waits.
  if (said.state === 'step') return { outcome: state.key === undefined || state.keep === undefined ? 'waiting' : 'step', ...words }
  if (said.state === 'waiting') return { outcome: 'waiting', ...words }
  const paid = state.expected.kind === 'token' ? await tokenPayout(ports.eth, claims, state, said, ownBlock, signal) : await sentPayout(ports, claims, state, said, ownBlock, signal)
  return paid.outcome === 'waiting' ? { outcome: 'waiting', ...words } : paid
}

/** The leg as `payout` leaves it, with the facilitator's words while it has something to wait for and when it failed. */
export function settled (state: LegState, paid: Payout): LegState {
  const { words: _words, ...rest } = state
  switch (paid.outcome) {
    case 'paid': return { ...rest, phase: 'done', delivered: paid.amount.toString(), ...(paid.ref === undefined ? {} : { payout: paid.ref }), ...(paid.transaction === undefined ? {} : { paidBy: paid.transaction }), ...(paid.preimage === undefined ? {} : { preimage: paid.preimage }) }
    case 'failed': return { ...failed(rest, 'the facilitator could not finish the payment'), ...(paid.words === undefined ? {} : { words: paid.words }) }
    case 'returned': return { ...undelivered(rest), phase: 'refunded' }
    case 'step': return { ...rest, phase: 'refund-pending', ...(paid.words === undefined ? {} : { words: paid.words }) }
    case 'waiting': return { ...rest, phase: 'confirming', ...(paid.words === undefined ? {} : { words: paid.words }) }
  }
}
