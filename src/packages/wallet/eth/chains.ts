// Which of the person's nodes a payment is read and sent through. The Ethereum nodes answer for the chain they are on, which is mainnet unless the person set another; a payment of a test network they are
// not on goes through that network's own nodes. A chain neither is on keeps the Ethereum nodes, whose chain then does not match the payment and refuses it. Only the browser's own payments are
// read this way: a site's transaction is for the chain its reads answer on.
import type { OrivonUse, StandardCode } from '../../../contracts/index.js'
import type { EthNetCall } from '../../../wallet/eth/eth-code.js'
import { SEPOLIA_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import { ETH_READ_CODE, ETH_SEND_CODE, SEPOLIA_CODE } from '../integration/declaration.js'
import { chainOf } from './crypto.js'
import { createChainReader } from './net.js'

export interface ChainNodes {
  readonly net: EthNetCall
  /** The code its reads are made through, and the one a transaction is sent through. */
  readonly read: StandardCode
  readonly send: StandardCode
}

/** The nodes of the chain `chainId`, or the Ethereum nodes when none is named. */
export type ChainPicker = (use: OrivonUse, chainId?: number) => Promise<ChainNodes>

export function createChainPicker (ethereum: ReturnType<typeof createChainReader>, sepolia: ReturnType<typeof createChainReader> = createChainReader(Date.now, SEPOLIA_CODE)): ChainPicker {
  return async (use, chainId) => {
    const main: ChainNodes = { net: ethereum(use), read: ETH_READ_CODE, send: ETH_SEND_CODE }
    if (chainId !== SEPOLIA_CHAIN_ID) return main
    const on = await chainOf(main.net).then(Number, (): undefined => undefined)
    return on === chainId ? main : { net: sepolia(use), read: SEPOLIA_CODE, send: SEPOLIA_CODE }
  }
}
