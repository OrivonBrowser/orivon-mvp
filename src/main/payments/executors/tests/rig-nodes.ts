// The nodes and the signer of a rig: what the browser's ports ask of them, and what else the fake Cryptos (`rig-money.ts`), the fake sending (`send-over.ts`) and the fake wallet (`rig-signer.ts`) do.
import type { BtcPort, EthPort, PaymentPorts, SignPort } from '../ports.js'
import type { Payer } from '../executor.js'
import type { EthFees } from '../../../../packages/wallet/eth/money/fees.js'

export interface Coin {
  readonly txid: string
  readonly index: number
  readonly sats: number
  readonly address: string
}

/** What spends an output: nothing the node lists, or a transaction, with the confirmations of the block that has it (0 while it is only in a mempool). */
export type Outspend = { readonly spent: false } | { readonly spent: true, readonly txid: string, readonly confirmations: number }

export interface EthNode extends EthPort {
  fees: (signal: AbortSignal) => Promise<EthFees | null>
  balance: (address: string, signal: AbortSignal) => Promise<bigint>
  tokenBalance: (token: string, address: string, signal: AbortSignal) => Promise<bigint>
  /** Takes signed bytes once and returns the transaction id. */
  send: (raw: Uint8Array, signal: AbortSignal) => Promise<string>
  transactionCount: (address: string, signal: AbortSignal) => Promise<number>
  estimateGas: (call: { readonly from: string, readonly to: string, readonly data?: Uint8Array, readonly value?: bigint }, signal: AbortSignal) => Promise<number>
  isKnown: (txid: string, signal: AbortSignal) => Promise<boolean>
  /** Set for a node that answers a receipt it does not have with nothing, as a third party's does; the light client gives an error. */
  answersNoReceipt?: boolean
}

export interface BtcNode extends BtcPort {
  coins: (address: string, signal: AbortSignal) => Promise<readonly Coin[]>
  send: (raw: Uint8Array, signal: AbortSignal) => Promise<string>
  /** What spends output `index` of transaction `txid`, or null while the node does not know that transaction. */
  outspend: (txid: string, index: number, signal: AbortSignal) => Promise<Outspend | null>
  /** The bytes of a transaction, or null while the node does not know it. */
  raw: (txid: string, signal: AbortSignal) => Promise<Uint8Array | null>
}

export interface SignNode extends SignPort {
  /** The finished transaction of a PSBT. */
  bitcoin: (psbt: Uint8Array, payer: Payer, signal: AbortSignal) => Promise<Uint8Array>
}

export interface RigPorts extends PaymentPorts {
  readonly eth: EthNode
  readonly btc: BtcNode
  readonly sign: SignNode
}
