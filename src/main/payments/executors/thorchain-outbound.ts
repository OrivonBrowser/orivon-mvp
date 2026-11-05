// What makes a swap done, or refunded: the destination chain showing it. THORNode only names the outbound transactions it believes were
// made; each one named is read from the chain it is on, and counts only when it carries the memo that ties it to this deposit
// (`OUT:` or `REFUND:` and the deposit's id) and pays the address the person gave, or the address the deposit came from, at least the
// least amount confirmed. An id the node invents, or a payment to anyone else, shows nothing here;
// a payout the router took back is not one when the same receipt carries the router's `TransferFailed` for it
// (*provisional*: whether the pinned router writes that event is settled by a mainnet-fork run). Against the pinned router, an Ether payout
// to an address that holds code is refused before the deposit (thorchain.ts).

import { MAX_OUT_TXS } from '../../../payments/clients/thornode.js'
import type { OutTx } from '../../../payments/clients/thornode.js'
import { decodeAddress } from '../../../wallet/btc/btc-address.js'
import { pinnedRouter } from '../../../wallet/eth/decoders/thorchain-router.js'
import { readTransferFailed, readTransferOut } from '../../../wallet/eth/thorchain-calls.js'
import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import { failed, isAbsorbing } from './executor.js'
import { BITCOIN_CONFIRMATIONS } from './bitcoin-transfer.js'
import { dataOutputText } from './thorchain-bitcoin.js'
import type { ThorchainPorts } from './thorchain-ports.js'
import type { SwapChain, ThorchainState } from './thorchain-state.js'

export interface OutboundDeps {
  readonly ports: ThorchainPorts
}

/** What a transaction on the destination chain shows of the swap: the payout, with the amount that arrived, or the refund. */
export type Seen = { readonly kind: 'paid', readonly amount: bigint } | { readonly kind: 'refunded' }

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])
const sameText = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The id THORChain writes in a memo for a deposit: the transaction id in capitals, without `0x`. */
const memoIdOf = (state: ThorchainState): string => state.txid.replace(/^0x/, '').toUpperCase()

/** The id of an outbound transaction as its chain spells it, or undefined when the node's text is not an id of that chain. */
function outboundId (out: OutTx): string | undefined {
  const hex = out.id.replace(/^0x/i, '').toLowerCase()
  if (!/^[0-9a-f]{64}$/.test(hex)) return undefined
  return out.chain === 'ETH' ? `0x${hex}` : hex
}

const kindOf = (memo: string, state: ThorchainState): Seen['kind'] | undefined => {
  if (sameText(memo, `OUT:${memoIdOf(state)}`)) return 'paid'
  return sameText(memo, `REFUND:${memoIdOf(state)}`) ? 'refunded' : undefined
}

async function bitcoinSeen (ports: ThorchainPorts, id: string, state: ThorchainState, signal: AbortSignal): Promise<Seen | undefined> {
  const tx = await ports.bitcoinTransaction(id, signal).catch(() => null)
  if (tx === null || tx.txid !== id || tx.confirmations < BITCOIN_CONFIRMATIONS) return undefined
  const memos = tx.outputs.map((output) => dataOutputText(output.script)).filter((text): text is string => text !== null)
  const memo = memos.length === 1 ? memos[0] : undefined
  const seen = memo === undefined ? undefined : kindOf(memo, state)
  const { payout, refundTo, source } = state.swap
  if (seen === 'paid' && payout.chain === 'BTC') {
    const to = decodeAddress(payout.destination)?.script
    const least = BigInt(payout.minimum)
    const paid = to === undefined ? undefined : tx.outputs.find((output) => sameBytes(output.script, to) && output.amount >= least)
    return paid === undefined ? undefined : { kind: 'paid', amount: paid.amount }
  }
  if (seen === 'refunded' && source === 'BTC') {
    const scripts = refundTo.map((address) => decodeAddress(address)?.script).filter((script): script is Uint8Array => script !== undefined)
    return tx.outputs.some((output) => output.amount > 0n && scripts.some((script) => sameBytes(output.script, script))) ? { kind: 'refunded' } : undefined
  }
  return undefined
}

async function ethereumSeen (ports: ThorchainPorts, id: string, state: ThorchainState, signal: AbortSignal): Promise<Seen | undefined> {
  const found = await ports.eth.receipt(id, MAINNET_CHAIN_ID, signal).catch(() => null)
  const router = pinnedRouter(MAINNET_CHAIN_ID)?.contract
  if (found === null || router === undefined || !found.verified || found.receipt.status !== 1 || found.receipt.transactionHash.toLowerCase() !== id) return undefined
  const { payout, refundTo, source, deposit } = state.swap
  const ofRouter = found.receipt.logs.filter((log) => log.removed !== true && sameText(log.address, router))
  // A router that could not send the Ether returns it to the vault and still writes the payout, so the payout stands only without this log.
  const bounced = ofRouter.map(readTransferFailed).filter((failure) => failure !== null)
  for (const log of ofRouter) {
    const out = readTransferOut(log)
    const seen = out === null ? undefined : kindOf(out.memo, state)
    if (out === null || seen === undefined || bounced.some((failure) => failure.to === out.to && failure.memo === out.memo)) continue
    if (seen === 'paid' && payout.chain === 'ETH' && sameText(out.to, payout.destination) && out.asset === (payout.token?.toLowerCase() ?? null) && out.amount >= BigInt(payout.minimum)) return { kind: 'paid', amount: out.amount }
    if (seen === 'refunded' && source === 'ETH' && refundTo.some((address) => sameText(address, out.to)) && out.asset === (deposit?.asset?.toLowerCase() ?? null) && out.amount > 0n) return { kind: 'refunded' }
  }
  return undefined
}

async function seenOn (ports: ThorchainPorts, out: OutTx, state: ThorchainState, signal: AbortSignal): Promise<Seen | undefined> {
  const id = outboundId(out)
  if (id === undefined) return undefined
  const chain: SwapChain | undefined = out.chain === 'BTC' || out.chain === 'ETH' ? out.chain : undefined
  if (chain === 'BTC') return await bitcoinSeen(ports, id, state, signal)
  return chain === 'ETH' ? await ethereumSeen(ports, id, state, signal) : undefined
}

/** One look at a swap whose deposit is in: done when a payout is seen, failed when the refund is, otherwise unchanged. */
export async function advanceSwap (deps: OutboundDeps, state: ThorchainState, signal: AbortSignal): Promise<ThorchainState> {
  if (isAbsorbing(state.phase)) return state
  const status = await deps.ports.thornode.depositStatus(state.txid, signal).catch(() => null)
  if (status === null) return state
  let refunded = false
  for (const out of status.outTxs.slice(0, MAX_OUT_TXS)) {
    const seen = await seenOn(deps.ports, out, state, signal)
    if (seen?.kind === 'paid') return { ...state, phase: 'done', delivered: seen.amount.toString() }
    if (seen?.kind === 'refunded') refunded = true
  }
  return refunded ? { ...failed(state, 'THORChain could not finish the swap and sent the deposit back, less its fees'), swap: state.swap } : state
}
