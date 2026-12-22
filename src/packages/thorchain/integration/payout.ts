// What makes a swap done, or refunded: the destination chain showing it. THORNode only names the outbound transactions it believes were
// made; each one named is read from the chain it is on, and counts only when it carries the memo that ties it to this deposit
// (`OUT:` or `REFUND:` and the deposit's id) and pays the address the person gave, or the address the deposit came from, at least the
// least amount confirmed. An id the node invents, or a payment to anyone else, shows nothing here; a payout the router took back is not
// one when the same receipt carries the router's `TransferFailed` for it (*provisional*: whether the pinned router writes that event is
// settled by a mainnet-fork run). An Ethereum deposit is in only when the router's own `Deposit` event shows it took it.
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import { readDepositEvent, readTransferFailed, readTransferOut } from './calls.js'
import type { Keep, KeptDeposit } from './keep.js'
import type { ChainReceipt, SwapReads } from './node-reads.js'
import { pinnedRouter } from './router.js'
import { MAX_OUT_TXS } from './thornode.js'
import type { OutTx } from './thornode.js'
import { dataOutputText } from './thorchain-memo.js'

/** Blocks a Bitcoin payout needs before it counts. */
export const BITCOIN_CONFIRMATIONS = 1

/** What `status` answers. */
export type LegStatus =
  | { readonly state: 'waiting' }
  | { readonly state: 'sent', readonly transaction: string, readonly delivered: string }
  | { readonly state: 'returned', readonly transaction: string }
  | { readonly state: 'failed', readonly words: string }

export const ROUTER_REFUSED_WORDS = 'the router did not take the deposit'

type Seen = { readonly kind: 'paid', readonly amount: bigint } | { readonly kind: 'refunded' }

interface Watched {
  readonly keep: Keep
  /** The id THORChain writes in a memo for the deposit. */
  readonly memoId: string
  /** Where a refund goes back to: the scripts of the coins the deposit spent, or the address that sent it. */
  readonly refundScripts: readonly Uint8Array[]
  readonly refundSender: string | null
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])
const sameText = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The id of an outbound transaction as its chain spells it, or undefined when the node's text is not an id of that chain. */
function outboundId (out: OutTx): string | undefined {
  const hex = out.id.replace(/^0x/i, '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hex)) return undefined
  return out.chain === 'ETH' ? `0x${hex}` : hex
}

const kindOf = (memo: string, watched: Watched): Seen['kind'] | undefined => {
  if (sameText(memo, `OUT:${watched.memoId}`)) return 'paid'
  return sameText(memo, `REFUND:${watched.memoId}`) ? 'refunded' : undefined
}

async function bitcoinSeen (reads: SwapReads, id: string, watched: Watched): Promise<Seen | undefined> {
  const tx = await reads.bitcoinTransaction(id).catch(() => null)
  if (tx === null || tx.txid !== id || tx.confirmations < BITCOIN_CONFIRMATIONS) return undefined
  const memos = tx.outputs.map((output) => dataOutputText(output.script)).filter((text): text is string => text !== null)
  const memo = memos.length === 1 ? memos[0] : undefined
  const seen = memo === undefined ? undefined : kindOf(memo, watched)
  const { payout, source } = watched.keep
  if (seen === 'paid' && payout.chain === 'BTC') {
    const to = decodeAddress(payout.to)?.script
    const least = BigInt(payout.min)
    const paid = to === undefined ? undefined : tx.outputs.find((output) => sameBytes(output.script, to) && output.amount >= least)
    return paid === undefined ? undefined : { kind: 'paid', amount: paid.amount }
  }
  if (seen === 'refunded' && source === 'BTC') {
    return tx.outputs.some((output) => output.amount > 0n && watched.refundScripts.some((script) => sameBytes(output.script, script))) ? { kind: 'refunded' } : undefined
  }
  return undefined
}

async function ethereumSeen (reads: SwapReads, id: string, watched: Watched): Promise<Seen | undefined> {
  const receipt = await reads.receipt(id).catch(() => null)
  const router = pinnedRouter(MAINNET_CHAIN_ID)?.contract
  if (receipt === null || router === undefined || receipt.status !== 1 || receipt.transactionHash.toLowerCase() !== id) return undefined
  const { payout, source, deposit } = watched.keep
  const ofRouter = receipt.logs.filter((log) => log.removed !== true && sameText(log.address, router))
  // A router that could not send the Ether returns it to the vault and still writes the payout, so the payout stands only without this log.
  const bounced = ofRouter.map(readTransferFailed).filter((failure) => failure !== null)
  for (const log of ofRouter) {
    const out = readTransferOut(log)
    const seen = out === null ? undefined : kindOf(out.memo, watched)
    if (out === null || seen === undefined || bounced.some((failure) => failure.to === out.to && failure.memo === out.memo)) continue
    if (seen === 'paid' && payout.chain === 'ETH' && sameText(out.to, payout.to) && out.asset === (payout.token?.toLowerCase() ?? null) && out.amount >= BigInt(payout.min)) return { kind: 'paid', amount: out.amount }
    if (seen === 'refunded' && source === 'ETH' && watched.refundSender !== null && sameText(watched.refundSender, out.to) && out.asset === (deposit?.asset?.toLowerCase() ?? null) && out.amount > 0n) return { kind: 'refunded' }
  }
  return undefined
}

/** Whether the router logged this deposit: its own `Deposit` event for the vault, the asset and the amount. */
function routerTookDeposit (receipt: ChainReceipt, deposit: KeptDeposit): boolean {
  return receipt.logs.some((log) => {
    if (log.removed === true || !sameText(log.address, deposit.router)) return false
    const event = readDepositEvent(log)
    return event !== null && event.vault === deposit.vault.toLowerCase() && event.asset === (deposit.asset?.toLowerCase() ?? null) && event.amount === BigInt(deposit.amount)
  })
}

/** The scripts of the coins a Bitcoin deposit spent, read from the transactions that made them. */
async function spentScripts (reads: SwapReads, txid: string): Promise<Uint8Array[]> {
  const deposit = await reads.bitcoinTransaction(txid)
  if (deposit === null) return []
  const scripts: Uint8Array[] = []
  for (const input of deposit.inputs) {
    const script = (await reads.bitcoinTransaction(input.txid))?.outputs[input.index]?.script
    if (script !== undefined) scripts.push(script)
  }
  return scripts
}

/** One look at a leg whose deposit the browser sent: `sent` when a payout is seen, `returned` when the refund is, otherwise waiting. */
export async function followSwap (reads: SwapReads, keep: Keep, txid: string): Promise<LegStatus> {
  if (keep.source === 'ETH') {
    const taken = await reads.receipt(txid)
    if (taken === null) return { state: 'waiting' }
    if (keep.deposit === undefined || taken.status !== 1 || !routerTookDeposit(taken, keep.deposit)) return { state: 'failed', words: ROUTER_REFUSED_WORDS }
  }
  const status = await reads.depositStatus(txid)
  if (status === null) return { state: 'waiting' }
  const outs = status.outTxs.slice(0, MAX_OUT_TXS)
  if (outs.length === 0) return { state: 'waiting' }
  const watched: Watched = {
    keep,
    memoId: txid.replace(/^0x/, '').toUpperCase(),
    refundScripts: keep.source === 'BTC' ? await spentScripts(reads, txid) : [],
    refundSender: keep.source === 'ETH' ? await reads.sender(txid) : null
  }
  let refunded: string | undefined
  for (const out of outs) {
    const id = outboundId(out)
    if (id === undefined) continue
    const seen = out.chain === 'BTC' ? await bitcoinSeen(reads, id, watched) : out.chain === 'ETH' ? await ethereumSeen(reads, id, watched) : undefined
    if (seen?.kind === 'paid') return { state: 'sent', transaction: id, delivered: seen.amount.toString() }
    if (seen?.kind === 'refunded') refunded = id
  }
  return refunded === undefined ? { state: 'waiting' } : { state: 'returned', transaction: refunded }
}
