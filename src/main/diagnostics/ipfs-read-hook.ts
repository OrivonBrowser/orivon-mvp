// How a report reads how the browser's reads of the IPFS node ended (a block, who provides a content id, the signed record of a name), without importing the
// standards folder: src/main/standards/ fills the reader once, when the providers are installed. Before that, and in a unit test, nothing was read.
// Counts only: a content id, a name, a record or a peer has no place in a report.

/** The three functions, each counted apart. */
export const IPFS_READ_FUNCTIONS = ['block', 'providers', 'nameRecord'] as const
/**
 * How a read ended. `answered`: a block, a list of providers or a record that checked. `none` and `ended` are a name's: the node said it has no record, and the newest
 * record has ended. The rest are the host's words for what it could not do: `refused` (not a content id or a key, or an option out of range), `notFound` (the node
 * has no such block), `limit` (a block past the bound, or a lookup already running), `unverifiable` (the node sent what does not check) and `unavailable`.
 */
export const IPFS_READ_ENDINGS = ['answered', 'none', 'ended', 'refused', 'notFound', 'limit', 'unverifiable', 'unavailable'] as const

export type IpfsReadFunction = typeof IPFS_READ_FUNCTIONS[number]
export type IpfsReadEnding = typeof IPFS_READ_ENDINGS[number]

export type IpfsReads = Readonly<Record<IpfsReadFunction, Readonly<Record<IpfsReadEnding, number>>>>

const none = (): Record<IpfsReadEnding, number> => Object.fromEntries(IPFS_READ_ENDINGS.map((ending) => [ending, 0])) as Record<IpfsReadEnding, number>
const NONE: IpfsReads = Object.fromEntries(IPFS_READ_FUNCTIONS.map((fn) => [fn, none()])) as IpfsReads

let reader: () => IpfsReads = () => NONE

export function setIpfsReadReader (next: typeof reader): void {
  reader = next
}

/** The reads' ends as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function ipfsReadReading (): IpfsReads {
  try {
    return reader()
  } catch {
    return NONE
  }
}

/** The reading restated function by function and ending by ending: a reader that knows more cannot put it in a report. */
export function ipfsReadsStated (reading: IpfsReads): IpfsReads {
  return Object.fromEntries(IPFS_READ_FUNCTIONS.map((fn) => [fn, Object.fromEntries(IPFS_READ_ENDINGS.map((ending) => [ending, reading[fn][ending]]))])) as IpfsReads
}
