// What the Boltz executor reaches the world through, on top of the Bitcoin ports it shares with the direct transfer: the chain reads a
// swap needs (the tip, the swap address's outputs and history, a transaction's bytes), the service's own word for where a swap is, and the
// wallet's refund key. The refund and its tip never depend on the service: only `service.status` reaches it.

import type { BtcPort, SignPort } from './ports.js'
import type { Payer } from './executor.js'

/** A transaction that touched an address, what it changed there in satoshis, and the height of the block that has it, or null while it is only in a mempool. */
export interface AddressTouch {
  readonly txid: string
  readonly sats: number
  readonly height: number | null
}

/** An output of an address the node lists as unspent. */
export interface ChainCoin {
  readonly txid: string
  readonly index: number
  readonly sats: number
}

export interface SwapChainPort {
  /** The height of the best chain, from the person's own Bitcoin node. */
  tip: (signal: AbortSignal) => Promise<number>
  /** The unspent outputs of `address`, confirmed or in the mempool. */
  unspent: (address: string, signal: AbortSignal) => Promise<readonly ChainCoin[]>
  /** The transactions that touched `address`, each with its net change to the address: negative for one that spent from it. */
  history: (address: string, signal: AbortSignal) => Promise<readonly AddressTouch[]>
  /** The bytes of a transaction, or null while the node does not know it. */
  raw: (txid: string, signal: AbortSignal) => Promise<Uint8Array | null>
}

export interface SwapServicePort {
  /** The service's word for where swap `id` is (`invoice.paid`...), or null when it does not know the swap. Throws a `PortError` when it cannot answer. */
  status: (id: string, signal: AbortSignal) => Promise<string | null>
}

export interface RefundSignPort {
  /** The 33-byte public key of the wallet's refund key at `index`. */
  refundKey: (index: number, payer: Payer, signal: AbortSignal) => Promise<Uint8Array>
  /**
   * The finished transaction of a refund PSBT signed with the refund key at `index`, after the person confirmed it on the payer's tab, or over
   * the wallet's activity page when there is none. `payeePath` is the derivation path of the address the PSBT pays, which the wallet proves is
   * the Account's own; left out, the PSBT pays the address the wallet pays from.
   */
  refund: (psbt: Uint8Array, index: number, payer: Payer, signal: AbortSignal, payeePath?: string) => Promise<Uint8Array>
}

export interface BoltzPorts {
  readonly btc: BtcPort
  readonly sign: SignPort & RefundSignPort
  readonly chain: SwapChainPort
  readonly service: SwapServicePort
}
