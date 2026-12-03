// The connection level of what Orivon ships, set by Orivon after reading what each one connects to. A provider the browser
// does not ship is rated by the Web3 Score provider or not at all, never by itself.

import type { ConnectionLevel, ConnectionLevels } from '../connection-levels.js'
import { ENS_ID, OG_ID } from '../../integrations/builtins/name-resolution.js'
import { GNOSIS_LIGHT_CLIENT_ID, HELIOS_ID, IPFS_NODE_ID, SWARM_NODE_ID } from '../../integrations/builtins/network-nodes.js'
import { PASSWORDS_CRYPTO_ID, PASSWORDS_PROVIDER_ID } from '../../integrations/builtins/passwords.js'
import { BTC_CRYPTO_ID, BTC_WALLET_PROVIDER_ID, ETH_CRYPTO_ID, ETH_WALLET_PROVIDER_ID, NOSTR_CRYPTO_ID, NOSTR_WALLET_PROVIDER_ID } from '../../wallet/builtins.js'
import { ENS_PROVIDER_ID, OG_PROVIDER_ID } from './names.js'
import { ETH_NET_PROVIDER_ID } from './eth-net.js'
import { GNOSIS_NET_PROVIDER_ID } from './gnosis-net.js'
import { IPFS_PROVIDER_ID } from './ipfs.js'
import { SWARM_PROVIDER_ID } from './swarm.js'

/** Who rates what the browser ships. */
export const RATER = 'Orivon'

export const BUILTIN_CONNECTION: Readonly<Record<string, ConnectionLevel>> = {
  [ETH_NET_PROVIDER_ID]: 2,
  [GNOSIS_NET_PROVIDER_ID]: 2,
  [ENS_PROVIDER_ID]: 2,
  [OG_PROVIDER_ID]: 2,
  [IPFS_PROVIDER_ID]: 3,
  [SWARM_PROVIDER_ID]: 3
}

/** The provider that answers for each built-in row of the registry. */
export const BUILTIN_ROW_PROVIDERS: Readonly<Record<string, string>> = {
  [HELIOS_ID]: ETH_NET_PROVIDER_ID,
  [GNOSIS_LIGHT_CLIENT_ID]: GNOSIS_NET_PROVIDER_ID,
  [ENS_ID]: ENS_PROVIDER_ID,
  [OG_ID]: OG_PROVIDER_ID,
  [IPFS_NODE_ID]: IPFS_PROVIDER_ID,
  [SWARM_NODE_ID]: SWARM_PROVIDER_ID,
  [PASSWORDS_CRYPTO_ID]: PASSWORDS_PROVIDER_ID,
  [ETH_CRYPTO_ID]: ETH_WALLET_PROVIDER_ID,
  [BTC_CRYPTO_ID]: BTC_WALLET_PROVIDER_ID,
  [NOSTR_CRYPTO_ID]: NOSTR_WALLET_PROVIDER_ID
}

/** The wallet's provider of each crypto code: it answers a site for the active Crypto of the code, the build's or an installed one. */
export const WALLET_PROVIDER_BY_CODE: Readonly<Record<string, string>> = {
  ETH_0_1: ETH_WALLET_PROVIDER_ID,
  BTC_0_1: BTC_WALLET_PROVIDER_ID,
  NOSTR_0_1: NOSTR_WALLET_PROVIDER_ID
}

export function rateBuiltins (levels: ConnectionLevels): void {
  for (const [id, level] of Object.entries(BUILTIN_CONNECTION)) levels.rate(id, { level, by: RATER })
}

export { connectionLine } from '../connection-levels.js'
