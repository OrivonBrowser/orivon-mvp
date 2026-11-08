// What a watched EthFS load says on the loading screen: which Ethereum node it asks, and how many chunks of the file it has read, then
// checked. The count follows `PieceTally`'s wording and pace, so an EthFS line reads like an IPFS or a Swarm one.

import { clipped, countLine, hostOf, PieceTally } from '../resolution/piece-tally.js'
import type { PieceNoun } from '../resolution/piece-tally.js'
import type { StepReport } from '../resolution/progress.js'
import { DATA_OFFSET, decodeFile } from './file.js'
import type { EthfsReader } from './reader.js'

/** The chunks once `readEthfsFile` has held each against its pointer, which it does after the last one arrived. */
const CHECKED: PieceNoun = { one: 'chunk', many: 'chunks' }
/** The chunks as they arrive. */
const READ: PieceNoun = { ...CHECKED, done: 'read' }

/** What a line calls a node whose name is an address that must not be said. */
const UNNAMED_NODE = 'your Ethereum node'

const WEB_ADDRESS = /^[a-z][a-z0-9+.-]*:\/\//i
/** A host a line never says: a number, an IPv6 address, a name with no dot, and the names a local network uses. */
const UNSAID_HOST = /^(?:[\d.]+|\[.*\]|[^.]*|.*\.(?:local|localhost|internal|lan|home\.arpa))(?::\d+)?$/i

/** How a line names an Ethereum node: the name the person gave it; a name that is a web address is cut to its host, and left unsaid when that host is private or numeric. */
export function nodeNamed (name: string): string {
  if (!WEB_ADDRESS.test(name)) return clipped(name)
  const host = hostOf(name)
  return host === undefined || UNSAID_HOST.test(host) ? UNNAMED_NODE : clipped(host)
}

/** What one node served: all a document read needs to say, and nothing that holds the load's report. */
export interface Served {
  readonly source: string
  readonly chunks: number
  readonly bytes: number
}

/** The line a document read says of the file its mount already read and checked. */
export const servedLine = (served: Served): string => countLine(served.source, served.bytes, served.chunks, CHECKED, served.chunks)

/**
 * One node's read of the file: counts the chunks as they arrive, and says them to `report` when one is given (a load nobody watches has none).
 * It counts the reads sent to the node and leaves `readEthfsFile` as it is (see README.md's Design notes for why).
 */
export class NodeReading {
  private chunks = 0
  private bytes = 0
  private live = true
  private readonly tally: PieceTally | undefined

  /** `source` is the node as a line names it; `filePointer` is lower-case; a File answered with more than `mostCode` bytes is not counted. */
  constructor (
    readonly source: string,
    private readonly report: StepReport | undefined,
    now: (() => number) | undefined,
    private readonly filePointer: string,
    private readonly mostCode: number
  ) {
    this.tally = report === undefined ? undefined : new PieceTally(report, READ, () => source, now)
  }

  /** `reader` with every answer of code counted: the File's own says how many chunks follow, and each chunk is one more read. */
  watching (reader: EthfsReader): EthfsReader {
    return {
      ...reader,
      getCode: async (address, block) => {
        const code = await reader.getCode(address, block)
        if (code instanceof Uint8Array) this.arrived(address.toLowerCase(), code)
        return code
      }
    }
  }

  /** The node served the file, every chunk held against its pointer: the count is said as checked, and nothing after it. */
  finish (): Served {
    const served = { source: this.source, chunks: this.chunks, bytes: this.bytes }
    this.report?.(servedLine(served), 1)
    this.live = false
    return served
  }

  /** The node did not serve it: a read of it still going says nothing from now on, so it never speaks over the next node's lines. */
  abandon (): void {
    this.live = false
  }

  private arrived (address: string, code: Uint8Array): void {
    if (address === this.filePointer) {
      this.planned(code)
      return
    }
    const content = Math.max(0, code.length - DATA_OFFSET)
    this.chunks++
    this.bytes += content
    if (this.live) this.tally?.add(content)
  }

  /** The File's own code lists its chunks; one that does not decode is refused by the library in its own words. */
  private planned (code: Uint8Array): void {
    if (!this.live || this.tally === undefined || code.length > this.mostCode) return
    let total: number
    try {
      total = new Set(decodeFile(code.subarray(DATA_OFFSET)).slices.map((slice) => slice.pointer)).size
    } catch {
      return
    }
    this.tally.plan(total)
    this.report?.(`Reading ${String(total)} ${total === 1 ? READ.one : READ.many} from ${this.source}`, 0)
  }
}
