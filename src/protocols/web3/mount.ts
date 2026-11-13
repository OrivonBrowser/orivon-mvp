// One page load's view of a contract: the block it reads at, the mode it declared, and what the reads of that load have kept. A mount
// is made by `Web3Client.mount` and given back to `read`; it holds nothing the chain could change under a read.

import type { Answer } from './answer.js'
import { LIMITS } from './limits.js'
import { Memo } from './memo.js'
import type { Mode } from './mode.js'

export class Web3Mount {
  /** `eip155:1:<address>@<block>`: the content a score provider files, and what the page's ETag is made from beside the row. */
  readonly identity: string
  readonly answers = new Memo<Answer>(LIMITS.cacheEntries, LIMITS.cacheBytes, (answer) => answer.held)
  readonly modes = new Memo<Mode>(LIMITS.cacheEntries)
  private readonly lifetime = new AbortController()

  constructor (
    /** In lower case. */
    readonly address: string,
    readonly block: number,
    readonly mode: Mode,
    /** The `.eth` name the address was reached by, null for an address. A next-chunk address naming it means the same contract. */
    readonly name: string | null
  ) {
    this.identity = `eip155:1:${address}@${block}`
  }

  /** Ends the work the mount still has under way: what a read started for it does not stop when the caller that asked gives up, only when the mount ends. */
  get signal (): AbortSignal {
    return this.lifetime.signal
  }

  close (): void {
    this.lifetime.abort()
    this.answers.clear()
    this.modes.clear()
  }
}
