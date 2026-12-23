// The Ether half of a transfer: Ether, or a pinned token's `transfer`. Every number of the transaction is chosen here and bounded (the nonce, the gas, the fee cap), checked as the bytes it will
// sign and again as the bytes that came back, and what became of it is read from a receipt and, for a token, its Transfer log. The one sender (`chain-transfer.ts`) sends the bytes and judges the leg.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { DirectAsset } from '../../../payments/assets.js'
import { ethFeesInBounds, ETHER_TRANSFER_GAS, gasLimitOf, TOKEN_TRANSFER_GAS_LIMIT } from '../../../payments/fees.js'
import { decodeTransfer, encodeTransfer, isTransferTo } from '../../../wallet/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import { isPinnedContract } from '../../../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../../../wallet/sign-payloads/eth-address.js'
import { sendFailure } from './chain-port.js'
import type { ChainPort, Seen } from './chain-port.js'
import type { ConfirmedLeg, LegState } from './executor.js'
import { LegError, refuse, refuseFee, refuseFeeBounds } from './executor.js'
import { holdLeg } from './place-holds.js'
import type { PlaceLedger } from './place-ledger.js'
import type { EthPort, EthReceipt, SignPort, EthTransaction } from './ports.js'

export const EXECUTOR_ID = 'direct-transfer'

export interface EthereumDeps {
  readonly now: () => number
  readonly testNetworks: () => boolean
  readonly receiptsProvable: () => boolean
  readonly eth: EthPort
  readonly sign: SignPort
  readonly nonces: PlaceLedger
}

type Ethereum = Exclude<DirectAsset, { readonly kind: 'bitcoin' }>

const hexOf = (value: bigint): string => `0x${value.toString(16)}`
const keyOf = (chainId: number, from: string): string => `${String(chainId)}:${from.toLowerCase()}`
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

/** The payee as bytes, or a refusal: an address that is not one, the zero address and a token contract all lose the funds. */
function payeeOf (destination: string): string {
  const bytes = parseAddress(destination)
  if (bytes === null) return refuse('the payee is not an Ethereum address')
  if (bytes.every((byte) => byte === 0) || isPinnedContract(destination)) return refuse('funds sent to this address could not be taken back')
  return toChecksumAddress(bytes)
}

export async function startEthereum (deps: EthereumDeps, input: ConfirmedLeg, asset: Ethereum, signal: AbortSignal): Promise<LegState> {
  const { leg, prepared, payer } = input
  const amount = leg.output
  if (leg.input !== amount || prepared.input !== amount || prepared.output !== amount) return refuse('the amounts of the leg do not match')
  if (asset.test && !deps.testNetworks()) return refuse('test networks are off')
  if (!asset.test && !deps.receiptsProvable()) return refuse('the payment could not be checked: Helios, the Ethereum light client, is off')
  const payee = payeeOf(input.destination)
  const expectedTo = asset.kind === 'token' ? asset.token.contract : payee
  if (!sameAddress(prepared.target, expectedTo)) return refuse('the prepared leg is not for this payee')

  if (await deps.eth.chainId(signal) !== asset.chainId) return refuse('the wallet is not on the network of this payment')
  const from = await deps.eth.address(payer, signal)
  const fees = await deps.eth.fees(signal)
  if (!ethFeesInBounds(fees)) return refuseFeeBounds(fees)
  const data = asset.kind === 'token' ? encodeTransfer(payee, amount) : undefined

  // The gas is the node's estimate with a quarter more, bounded: a payee that is a contract can need more than a plain transfer's 21,000. The quote reserves the same limit for a plain transfer.
  const estimate = BigInt(await deps.eth.estimateGas({ from, to: expectedTo, ...(data === undefined ? { value: amount } : { data }) }, signal))
  const floor = asset.kind === 'ether' ? ETHER_TRANSFER_GAS : 1n
  if (estimate < floor || estimate > TOKEN_TRANSFER_GAS_LIMIT) return refuse('the payment asks for more gas than a transfer needs')
  const gas = gasLimitOf(estimate, TOKEN_TRANSFER_GAS_LIMIT)
  const feeCap = gas * fees.maxFeePerGas
  // Read at the payment's turn on the ledger: a payment that held the address meanwhile may have spent what was there.
  const enough = async (): Promise<void> => {
    const [coin, held] = await Promise.all([deps.eth.balance(from, signal), asset.kind === 'token' ? deps.eth.tokenBalance(asset.token.contract, from, signal) : Promise.resolve(0n)])
    if (asset.kind === 'token' && held < amount) refuseFee('input')
    if (asset.kind === 'token' ? coin < feeCap : coin < amount + feeCap) refuseFee()
  }

  // Decoded before it is signed: the recipient and the amount of what the Account will be asked to sign are the leg's.
  if (data !== undefined) {
    const read = decodeTransfer(data)
    if (read === null || !sameAddress(read.to, payee) || read.amount !== amount) return refuse('the transaction does not pay what the leg says')
  }

  const key = keyOf(asset.chainId, from)
  return await deps.nonces.exclusive(key, async (floor) => {
    if (signal.aborted) throw new LegError('unavailable', 'the payment was cancelled before it was signed')
    await enough()
    const nonce = deps.nonces.free(key, Math.max(await deps.eth.transactionCount(from, signal), floor))
    const transaction: EthTransaction = {
      from,
      to: expectedTo,
      ...(asset.kind === 'ether' ? { value: hexOf(amount) } : {}),
      ...(data === undefined ? {} : { data }),
      nonce,
      gas: Number(gas),
      maxFeePerGas: hexOf(fees.maxFeePerGas),
      maxPriorityFeePerGas: hexOf(fees.maxPriorityFeePerGas),
      chainId: asset.chainId
    }
    const raw = await deps.sign.ethereum(transaction, payer, signal)
    const read = readSignedTransaction(raw)
    const pays = read !== null && read.chainId === asset.chainId && read.nonce === nonce && read.to === expectedTo.toLowerCase() && read.gas === gas && read.maxFeePerGas === fees.maxFeePerGas &&
      (asset.kind === 'ether' ? read.value === amount && read.data.length === 0 : read.value === 0n && decodeTransfer(read.data)?.amount === amount && sameAddress(decodeTransfer(read.data)?.to ?? '', payee))
    if (!pays) throw new LegError('refused', 'the signed transaction is not the payment that was confirmed')
    deps.nonces.take(key, nonce)
    // Held from the signature to a block, still inside the turn: no payment is let in between.
    const signedAt = deps.now()
    holdLeg(deps.nonces, { chainId: asset.chainId, from, nonce, signedAt, txid: read.txid }, signedAt)
    return {
      executor: EXECUTOR_ID,
      phase: 'signed',
      network: 'ethereum',
      payer: payer.origin,
      chainId: asset.chainId,
      from,
      nonce,
      signedHex: bytesToHex(raw),
      txid: read.txid,
      expected: { kind: asset.kind, to: payee, amount: amount.toString(), ...(asset.kind === 'token' ? { token: asset.token.contract } : {}) },
      signedAt
    }
  }, signal, input.waiting)
}

/** What a receipt says of the leg's transaction, for the sender to judge. */
function seenIn (state: LegState, receipt: EthReceipt, verified: boolean): Seen {
  if (receipt.transactionHash.toLowerCase() !== state.txid || receipt.status === null) return { state: 'known', proven: false }
  if (receipt.status !== 1) return { state: 'failed', proven: verified }
  if (state.expected.kind === 'token') {
    const token = state.expected.token ?? ''
    const moved = receipt.logs.some((log) => log.removed !== true && isTransferTo(log, token, state.expected.to, BigInt(state.expected.amount)))
    if (!moved) return { state: 'failed', proven: verified, failure: 'the token did not move to the payee' }
  }
  return { state: 'mined', proven: verified }
}

/** Ether's side of the one sender: the network's refusal of the bytes is the only refusal, and a node that knows the transaction or has its receipt shows it. */
export function createNumberedPort (eth: Pick<EthPort, 'send' | 'receipt' | 'isKnown' | 'transactionCount'>): ChainPort {
  return {
    send: async (state, signal) => await eth.send(hexToBytes(state.signedHex), signal).then(() => 'sent' as const, sendFailure),
    async look (state, signal) {
      const found = await eth.receipt(state.txid, state.chainId ?? 0, signal).catch((): undefined => undefined)
      if (found !== undefined && found !== null) return seenIn(state, found.receipt, found.verified)
      const known = await eth.isKnown(state.txid, signal).catch((): undefined => undefined)
      if (known === undefined) return undefined
      return { state: known ? 'known' : 'none', proven: false }
    },
    next: async (state, signal) => await eth.transactionCount(state.from, signal).catch((): undefined => undefined)
  }
}
