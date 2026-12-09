// What a report states of the light clients: how many servers of their own the person named for each chain. Counts only, never an address.
import type { SettingKey } from '../settings/schema.js'

/** How many addresses of their own the person named for one chain's light client, in each field. */
export interface OwnServerCount {
  readonly execution: number
  readonly beacon: number
}

export interface OwnServers {
  readonly ethereum: OwnServerCount
  readonly gnosis: OwnServerCount
}

const addressLines = (text: unknown): number => typeof text === 'string' ? text.split('\n').filter((line) => line.trim() !== '').length : 0

/** The person's own servers for one chain, as a light client asks them: none while Orivon's are chosen, whatever the address settings still hold. */
function ownServerCount (get: (key: SettingKey) => unknown, chain: 'eth' | 'gnosis'): OwnServerCount {
  if (get(`web3.${chain}Servers`) !== 'custom') return { execution: 0, beacon: 0 }
  return { execution: addressLines(get(`web3.${chain}Rpcs`)), beacon: addressLines(get(`web3.${chain}Beacon`)) }
}

export function reportedOwnServers (get: (key: SettingKey) => unknown): OwnServers {
  return { ethereum: ownServerCount(get, 'eth'), gnosis: ownServerCount(get, 'gnosis') }
}
