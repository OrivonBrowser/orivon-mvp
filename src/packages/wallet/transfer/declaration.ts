// How the wallet declares the direct transfer: a `payment` integration that offers `transfer:X>X` for every asset its Cryptos hold, run as a Worker. The browser builds,
// signs and sends the transfer through the Crypto of the coin, so the integration reaches no server and no key. Pure data.

import type { CoinAsset, PaymentIntegration } from '../../../contracts/index.js'
import { BTC_ASSETS } from '../btc/money/assets.js'
import { ETH_ASSETS } from '../eth/money/assets.js'
import { ORIVON_MARK } from '../integration/marks.js'

export const TRANSFER_DECLARATION_ID = 'transfer'
export const TRANSFER_NAME = 'Orivon direct transfer'
export const TRANSFER_SCRIPT_PATH = '/transfer.js'
export const TRANSFER_ENTRY = 'transfer.js'

/** The read the integration makes, to offer a transfer of an Ethereum asset only on the chain the person's node answers. */
export const TRANSFER_CHAIN_CODE = 'ETH_NET_0_1_READONLY'

/** The route of one asset: from it to itself, spelled with its symbol (`USDC@sepolia` on a test network). */
const routeOf = ({ asset }: CoinAsset): string => `transfer:${asset}>${asset}`

export const TRANSFER_LEGS: readonly string[] = [...ETH_ASSETS, ...BTC_ASSETS].map(routeOf)

export const TRANSFER_DECLARATION: PaymentIntegration = {
  type: 'payment',
  id: TRANSFER_DECLARATION_ID,
  name: TRANSFER_NAME,
  icon: ORIVON_MARK,
  hosting: 'worker',
  entry: TRANSFER_ENTRY,
  legs: TRANSFER_LEGS,
  uses: [{ code: TRANSFER_CHAIN_CODE, optional: true, why: 'To offer a payment in Ether or a token only on the network your Ethereum node is on.' }]
}
