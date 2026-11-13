// One page load's view of a contract: the block it reads at, the mode it declared, and what the reads of that load have kept. A mount
// is made by `Web3Client.mount` and given back to `read`; it holds nothing the chain could change under a read.

import type { Answer } from './answer.js'
import type { ByteBudget } from './budget.js'
import type { Web3Chain } from './chain.js'
import { LIMITS } from './limits.js'
import { Memo } from './memo.js'
import type { Mode } from './mode.js'

export class Web3Mount {
  /** `eip155:1:<address>@<block>`: the content a score provider files, and what the page's ETag is made from beside the row. */
  readonly identity: string
  readonly answers: Memo<Answer, Web3Chain>
  readonly modes: Memo<Mode, Web3Chain>
  private readonly lifetime = new AbortController()

  constructor (
    /** In lower case. */
    readonly address: string,
    readonly block: number,
    readonly mode: Mode,
    /** The `.eth` name the address was reached by, null for an address. A next-chunk address naming it means the same contract. */
    readonly name: string | null,
    /** What the answers of this mount count against, beside the mounts that share it. */
    budget?: ByteBudget,
    /** How long work whose last reader left is kept; `LIMITS.workGraceMs` by default. */
    graceMs?: number
  ) {
    this.identity = `eip155:1:${address}@${block}`
    const grace = graceMs === undefined ? {} : { graceMs }
    this.answers = new Memo<Answer, Web3Chain>(LIMITS.cacheEntries, LIMITS.cacheBytes, (answer) => answer.held, budget, { shed: (answer) => { answer.shed?.() }, ...grace })
    this.modes = new Memo<Mode, Web3Chain>(LIMITS.cacheEntries, Infinity, () => 0, budget, grace)
  }

  /** Ends the work the mount still has under way, and what a read of it was waiting for. */
  get signal (): AbortSignal {
    return this.lifetime.signal
  }

  close (): void {
    this.lifetime.abort()
    this.answers.clear()
    this.modes.clear()
  }
}
