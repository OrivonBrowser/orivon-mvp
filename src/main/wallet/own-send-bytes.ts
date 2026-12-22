// Whether the bytes about to be signed pay what a send's entry holds: the account, the asset, the chain and the amount, read with the wallet's own readers and never
// from a field a caller wrote beside them. The send book finds an entry by its token alone; this is what the signature is held to while the browser reads the bytes it signs.
import { hexToBytes } from '@noble/hashes/utils.js'
import type { SignRequest } from '../../wallet/account.js'
import { encodeAddress } from '../../wallet/btc/btc-address.js'
import { readPsbt, viewOutputs } from '../../wallet/btc/psbt-inspect.js'
import { decodeTransfer } from '../../wallet/eth/eth-token-calls.js'
import { pinnedToken } from '../../wallet/eth/tokens.js'
import { BTC_PSBT } from '../../wallet/sign-payloads/btc.js'
import { ETH_PAYLOAD_TAGS } from '../../wallet/sign-payloads/eth.js'
import { toChecksumAddress } from '../../wallet/sign-payloads/eth-address.js'
import { parseUnsignedTransaction } from '../../wallet/sign-payloads/eth-transaction.js'
import { keyOfAccount } from './send-book.js'
import type { PaidAsset, SendEntry } from './send-book.js'

const ETH = 'ETH_0_1'
const BTC = 'BTC_0_1'

/** What the bytes pay, in the entry's own terms; the chain is the transaction's own, whole. */
interface Paid {
  readonly account: string
  readonly asset: { readonly kind: 'ether', readonly chainId: bigint } | { readonly kind: 'token', readonly chainId: bigint, readonly contract: string } | { readonly kind: 'bitcoin' }
  readonly amount: bigint
}

/** What an Ether transfer pays (the `to` and the value), or what a pinned token's `transfer` pays (the recipient and the amount); null for any other transaction, message or bytes. */
function ethPaidBy (request: SignRequest): Paid | null {
  const { payload } = request
  if (request.payloadType !== 'eth-transaction' || payload[0] !== ETH_PAYLOAD_TAGS['eth-transaction']) return null
  const tx = parseUnsignedTransaction(payload.subarray(1))
  if (tx === null || tx.to === null) return null
  const to = toChecksumAddress(tx.to)
  if (tx.data.length === 0) return { account: to, asset: { kind: 'ether', chainId: tx.chainId }, amount: tx.value }
  if (tx.value !== 0n || pinnedToken(tx.chainId, to) === undefined) return null
  const call = decodeTransfer(tx.data)
  return call === null ? null : { account: toChecksumAddress(hexToBytes(call.to.slice(2))), asset: { kind: 'token', chainId: tx.chainId, contract: to }, amount: call.amount }
}

/** What a Bitcoin payment on the main network pays besides the person's own change: the one address and the sum of its outputs; null when it pays two, or data, or a script with no address. */
function btcPaidBy (request: SignRequest, owns: ((script: Uint8Array) => boolean) | undefined): Paid | null {
  if (request.payloadType !== BTC_PSBT || request.context.network !== 'mainnet') return null
  const tx = readPsbt(request.payload)
  if (tx === null) return null
  let payee: string | undefined
  let total = 0n
  for (const output of viewOutputs(tx)) {
    if (owns?.(output.script) === true) continue
    const address = encodeAddress(output.script, 'mainnet')
    if (address === null || (payee !== undefined && address !== payee)) return null
    payee = address
    total += output.amount
  }
  return payee === undefined ? null : { account: payee, asset: { kind: 'bitcoin' }, amount: total }
}

/** Whether the entry's asset is the one the bytes pay: the same kind, the same chain id exactly, and for a token the same contract in any case. */
function sameAsset (held: PaidAsset, read: Paid['asset']): boolean {
  if (held.kind === 'bitcoin') return read.kind === 'bitcoin'
  if (read.kind === 'bitcoin' || held.kind !== read.kind) return false
  if (!Number.isSafeInteger(held.chainId) || BigInt(held.chainId) !== read.chainId) return false
  return held.kind === 'ether' || (read.kind === 'token' && held.contract.toLowerCase() === read.contract.toLowerCase())
}

/**
 * Whether the bytes of `request`, asked in the coin of `code`, pay exactly what `entry` holds. `owns` says which Bitcoin outputs are the person's own change;
 * without it every output is a payee.
 */
export function paysEntry (entry: SendEntry, code: string, request: SignRequest, owns?: (script: Uint8Array) => boolean): boolean {
  const paid = code === ETH ? ethPaidBy(request) : code === BTC ? btcPaidBy(request, owns) : null
  return paid !== null && keyOfAccount(code, paid.account) === keyOfAccount(code, entry.account) && entry.amount === paid.amount && sameAsset(entry.asset, paid.asset)
}
