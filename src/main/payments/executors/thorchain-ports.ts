// What the THORChain executor reaches the world through, beyond the ports of any payment: THORNode, the wallet's builder for a Bitcoin
// deposit that carries a memo, a Bitcoin transaction read back by its id, and the code at an Ethereum address. The wiring over the router is `thorchain-router-ports.ts`.

import type { EthereumNetwork } from '../../../payments/assets.js'
import type { DepositStatus, SwapQuote, SwapQuoteRequest } from '../../../payments/clients/thornode.js'
import type { AgreedVault } from '../../../payments/clients/thornode-quorum.js'
import type { PaymentPorts } from './direct-transfer.js'
import type { Payer } from './executor.js'
import type { Coin } from './ports.js'

export interface ThornodePort {
  quote: (request: SwapQuoteRequest, signal?: AbortSignal) => Promise<SwapQuote>
  /** The vaults two or more independent operators name, each with the operators that did; a chain they differ on has none. */
  inboundAddresses: (signal?: AbortSignal) => Promise<readonly AgreedVault[]>
  /** What the node says of the deposit with transaction id `hash`, or null while it has not seen it. The node's word: the payout is checked on the destination chain. */
  depositStatus: (hash: string, signal: AbortSignal) => Promise<DepositStatus | null>
}

/** An output the wallet is asked to build: a payment to an address, or one data output (the memo, as hexadecimal). */
export type DepositOutput = { readonly address: string, readonly amountSats: number } | { readonly data: string }

/** A Bitcoin transaction as the person's node shows it. */
export interface BitcoinTransaction {
  /** Computed from the bytes the node returned, never the id that was asked for. */
  readonly txid: string
  readonly confirmations: number
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
}

export interface ThorchainPorts extends PaymentPorts {
  readonly thornode: ThornodePort
  /** The PSBT of a deposit: the vault first, the memo as one data output, the change last. */
  buildDeposit: (outputs: readonly DepositOutput[], feeRate: number, coins: readonly Coin[], payer: Payer, signal: AbortSignal) => Promise<{ readonly psbt: Uint8Array, readonly changeAddress: string | null }>
  /** The transaction with id `txid`, or null while the node does not know it. */
  bitcoinTransaction: (txid: string, signal: AbortSignal) => Promise<BitcoinTransaction | null>
  /** The code at an Ethereum address on `network` (mainnet when none), empty for an account; read through the light client, and a failure when it did not check the answer. */
  code: (address: string, signal: AbortSignal, network?: EthereumNetwork) => Promise<Uint8Array>
}
