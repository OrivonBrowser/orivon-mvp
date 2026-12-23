// What an executor reaches the world through besides the money of the coin's Crypto: what it reads of the chains itself, and the wallet. Each port is a few
// functions, so an executor runs under plain tests with fakes, and the wiring (`router-ports.ts`) is the one place that names a code.

import type { EthFees } from '../../../payments/fees.js'
import type { Payer } from './executor.js'

/** A port that could not do what was asked. `rejected`: the network read the request and refused it. `unknown`: a send whose outcome is not known. `unavailable`: nothing was done. */
export class PortError extends Error {
  override readonly name = 'PortError'
  constructor (readonly kind: 'rejected' | 'unknown' | 'unavailable', message: string = kind) { super(message) }
}

export interface EthLog {
  readonly address: string
  readonly topics: readonly string[]
  readonly data: Uint8Array
  readonly removed?: boolean
}

export interface EthReceipt {
  readonly transactionHash: string
  readonly status: number | null
  readonly blockNumber: number
  readonly logs: readonly EthLog[]
}

/** What a mined transaction handed to the contract it called: its input data, and whether the built-in light client checked the answer. */
export interface EthInput {
  readonly transactionHash: string
  readonly input: Uint8Array
  readonly verified: boolean
}

/** The transaction an Ethereum signature is asked for: every field the Crypto would otherwise fill in, filled in here and bounded. */
export interface EthTransaction {
  readonly from: string
  readonly to: string
  /** Hex quantity; absent for a transaction that sends no Ether. */
  readonly value?: string
  readonly data?: Uint8Array
  readonly nonce: number
  readonly gas: number
  readonly maxFeePerGas: string
  readonly maxPriorityFeePerGas: string
  readonly chainId: number
}

export interface EthPort {
  /** The chain the wallet's Ethereum reads answer on. */
  chainId: (signal: AbortSignal) => Promise<number>
  /** The address the wallet pays from for this payer. */
  address: (payer: Payer, signal: AbortSignal) => Promise<string>
  fees: (signal: AbortSignal) => Promise<EthFees | null>
  balance: (address: string, signal: AbortSignal) => Promise<bigint>
  tokenBalance: (token: string, address: string, signal: AbortSignal) => Promise<bigint>
  /** The receipt of a transaction on the chain, and whether the built-in light client checked it; null while it is not mined. */
  receipt: (txid: string, chainId: number, signal: AbortSignal) => Promise<{ readonly receipt: EthReceipt, readonly verified: boolean } | null>
  /** The input data of a transaction on the chain, read through the same light client as the receipt; null while the node does not know it. */
  input: (txid: string, chainId: number, signal: AbortSignal) => Promise<EthInput | null>
  /** The code at an address, proven by the built-in light client only; `network` names the chain's node when it is not the default one. */
  code: (address: string, signal: AbortSignal, network?: string) => Promise<Uint8Array>
}

/** The person's own address a later step may pay: the address and its derivation path, or why there is none. */
export type FreshAddress = { readonly ok: true, readonly address: string, readonly path: string } | { readonly ok: false, readonly reason: string }

/** Makes the ports for the paying site: every call is made on its behalf. */
export type PortsFor = (origin: string) => PaymentPorts

/** Everything payments ask of a chain and of the wallet. */
export interface PaymentPorts {
  readonly eth: EthPort
  readonly btc: BtcPort
  readonly sign: SignPort
}

/** What the holds of an address ask the chain about one transaction in its line (`lineReads` of the Crypto port). */
export interface LineReads {
  transactionCount: (address: string, signal: AbortSignal) => Promise<number>
  isKnown: (txid: string, signal: AbortSignal) => Promise<boolean>
}

export interface BtcPort {
  address: (payer: Payer, signal: AbortSignal) => Promise<string>
  /** Satoshis per virtual byte for the next block or two. */
  feeRate: (signal: AbortSignal) => Promise<number | null>
  /** Confirmations of a transaction, or null while the node does not know it. */
  confirmations: (txid: string, signal: AbortSignal) => Promise<number | null>
  /** The public key of the Account at the leg's index. */
  legKey: (index: number, payer: Payer, signal: AbortSignal) => Promise<Uint8Array>
  /** An address of the person's own that no payment has used. */
  freshAddress: (signal: AbortSignal) => Promise<FreshAddress>
}

export interface SignPort {
  /** The signed bytes of an Ethereum transaction, after the person confirmed it on the payer's tab. */
  ethereum: (transaction: EthTransaction, payer: Payer, signal: AbortSignal) => Promise<Uint8Array>
  /** Signs a spend of coins locked to the leg's key, after the person confirmed it; `payeePath` names the person's own address it pays. */
  leafSpend: (psbt: Uint8Array, index: number, payer: Payer, signal: AbortSignal, payeePath?: string) => Promise<{ readonly raw: Uint8Array, readonly txid: string }>
}
