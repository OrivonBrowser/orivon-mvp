// How the reads of the IPFS node ended, counted for the report: counts only, never a content id, a name, a record or a peer.

import { IPFS_READ_ENDINGS, IPFS_READ_FUNCTIONS } from '../../diagnostics/ipfs-read-hook.js'
import type { IpfsReadEnding, IpfsReadFunction, IpfsReads } from '../../diagnostics/ipfs-read-hook.js'

export type { IpfsReadEnding, IpfsReadFunction }

/** What a reply of the host that was not an answer says of how the read ended. */
export const READ_ENDING_OF_FAILURE = { refused: 'refused', 'not-found': 'notFound', limit: 'limit', unverifiable: 'unverifiable', unavailable: 'unavailable' } as const satisfies Record<string, IpfsReadEnding>

/** Notes how a read ended; it never throws. */
export type NoteIpfsRead = (fn: IpfsReadFunction, ending: IpfsReadEnding) => void

const none = (): Record<IpfsReadEnding, number> => Object.fromEntries(IPFS_READ_ENDINGS.map((ending) => [ending, 0])) as Record<IpfsReadEnding, number>

export function createIpfsReadCounts (): { readonly note: NoteIpfsRead, readonly read: () => IpfsReads } {
  const counts = Object.fromEntries(IPFS_READ_FUNCTIONS.map((fn) => [fn, none()])) as Record<IpfsReadFunction, Record<IpfsReadEnding, number>>
  return {
    note: (fn, ending) => {
      if (IPFS_READ_FUNCTIONS.includes(fn) && IPFS_READ_ENDINGS.includes(ending)) counts[fn][ending] += 1
    },
    read: () => Object.fromEntries(IPFS_READ_FUNCTIONS.map((fn) => [fn, { ...counts[fn] }])) as IpfsReads
  }
}
