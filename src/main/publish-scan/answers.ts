// What the person answered for a CID, kept for the caller that asked and for that CID alone: a second publish of the same bytes by the same
// caller does not ask again, and any other CID, or any other caller, does. The book lives for the run: an answer is not a standing permission. An answer is also
// for the caller as it was: a Delete of its site retires its partitions, and an answer given before that is asked again.

import { MAX_REMEMBERED_ANSWERS } from './limits.js'
import type { PublishVerdict } from './gate.js'

export type GateAnswer = 'publish' | 'exclude' | 'ask-agent'

export class AnswerBook {
  /** Each answer with the retirements the caller's partitions had when it was given. */
  readonly #kept = new Map<string, { readonly answer: GateAnswer, readonly verdict: PublishVerdict, readonly retirements: number }>()

  /** What was answered for `cid` by `caller`, with the verdict it gave, unless a partition of the caller was retired since: `retirements` is the number now. A principal and a CID never hold a newline. */
  recall (caller: string, cid: string, retirements = 0): { readonly answer: GateAnswer, readonly verdict: PublishVerdict } | undefined {
    const kept = this.#kept.get(`${caller}\n${cid}`)
    return kept?.retirements === retirements ? { answer: kept.answer, verdict: kept.verdict } : undefined
  }

  remember (caller: string, cid: string, answer: GateAnswer, verdict: PublishVerdict, retirements = 0): void {
    const key = `${caller}\n${cid}`
    this.#kept.delete(key)
    this.#kept.set(key, { answer, verdict, retirements })
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size <= MAX_REMEMBERED_ANSWERS) break
      this.#kept.delete(oldest)
    }
  }

  /** Forgets every answer `caller` gave, as when its data is deleted. */
  forget (caller: string): void {
    for (const key of [...this.#kept.keys()]) if (key.startsWith(`${caller}\n`)) this.#kept.delete(key)
  }

  /** Forgets every answer: cached data was cleared, which took the files they were given for out of the node. */
  clear (): void {
    this.#kept.clear()
  }

  get size (): number {
    return this.#kept.size
  }
}
