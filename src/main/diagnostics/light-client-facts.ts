// What a report states of the light clients: how many servers of their own the person named for each chain, and how the reads of logs over a range of
// blocks ended. Counts only, never an address, a topic or a range.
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

/** How the reads of logs over a range of blocks ended on one chain: `split` were checked in several pieces, and the three `too` ones were refused in words that ask for a smaller range. */
export interface LogReadOutcomes {
  readonly answered: number
  readonly split: number
  readonly tooWide: number
  readonly tooSlow: number
  readonly tooLarge: number
  readonly failed: number
}

export interface LogReads {
  readonly ethereum: LogReadOutcomes
  readonly gnosis: LogReadOutcomes
}

export const logReadsStated = ({ answered, split, tooWide, tooSlow, tooLarge, failed }: LogReadOutcomes): LogReadOutcomes => ({ answered, split, tooWide, tooSlow, tooLarge, failed })

const addressLines = (text: unknown): number => typeof text === 'string' ? text.split('\n').filter((line) => line.trim() !== '').length : 0

/** The person's own servers for one chain, as a light client asks them: none while Orivon's are chosen, whatever the address settings still hold. */
function ownServerCount (get: (key: SettingKey) => unknown, chain: 'eth' | 'gnosis'): OwnServerCount {
  if (get(`web3.${chain}Servers`) !== 'custom') return { execution: 0, beacon: 0 }
  return { execution: addressLines(get(`web3.${chain}Rpcs`)), beacon: addressLines(get(`web3.${chain}Beacon`)) }
}

export function reportedOwnServers (get: (key: SettingKey) => unknown): OwnServers {
  return { ethereum: ownServerCount(get, 'eth'), gnosis: ownServerCount(get, 'gnosis') }
}
