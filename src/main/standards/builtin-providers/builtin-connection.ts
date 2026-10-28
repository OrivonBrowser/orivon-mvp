// The connection level of what Orivon ships, set by Orivon after reading what each one connects to. A provider the browser
// does not ship is rated by the Web3 Score provider or not at all, never by itself.

import type { ConnectionLevel, ConnectionLevels, ConnectionRating } from '../connection-levels.js'
import { ENS_PROVIDER_ID } from './names.js'
import { ETH_NET_PROVIDER_ID } from './eth-net.js'
import { IPFS_PROVIDER_ID } from './ipfs.js'
import { SWARM_PROVIDER_ID } from './swarm.js'

const RATER = 'Orivon'

export const BUILTIN_CONNECTION: Readonly<Record<string, ConnectionLevel>> = {
  [ETH_NET_PROVIDER_ID]: 2,
  [ENS_PROVIDER_ID]: 2,
  [IPFS_PROVIDER_ID]: 3,
  [SWARM_PROVIDER_ID]: 3
}

export function rateBuiltins (levels: ConnectionLevels): void {
  for (const [id, level] of Object.entries(BUILTIN_CONNECTION)) levels.rate(id, { level, by: RATER })
}

/** The line shown beside a provider: "Connection L2 · Orivon". */
export function connectionLine (rating: ConnectionRating | 'not rated'): string {
  return rating === 'not rated' ? 'Connection not rated' : `Connection L${String(rating.level)} · ${rating.by}`
}
