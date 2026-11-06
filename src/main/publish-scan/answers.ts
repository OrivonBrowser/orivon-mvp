// What the person answered for a CID, kept for the caller that asked and for that CID alone: a second publish of the same bytes by the same
// caller does not ask again, and any other CID, or any other caller, does. The book lives for the run: an answer is not a standing permission.

import { MAX_REMEMBERED_ANSWERS } from './limits.js'
import type { PublishVerdict } from './gate.js'

export type GateAnswer = 'publish' | 'exclude' | 'ask-agent'

export class AnswerBook {
  readonly #kept = new Map<string, { readonly answer: GateAnswer, readonly verdict: PublishVerdict }>()

  /** What was answered for `cid` by `caller`, with the verdict it gave; a principal and a CID never hold a newline. */
  recall (caller: string, cid: string): { readonly answer: GateAnswer, readonly verdict: PublishVerdict } | undefined {
    return this.#kept.get(`${caller}\n${cid}`)
  }

  remember (caller: string, cid: string, answer: GateAnswer, verdict: PublishVerdict): void {
    const key = `${caller}\n${cid}`
    this.#kept.delete(key)
    this.#kept.set(key, { answer, verdict })
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size <= MAX_REMEMBERED_ANSWERS) break
      this.#kept.delete(oldest)
    }
  }

  /** Forgets every answer `caller` gave, as when its data is deleted. */
  forget (caller: string): void {
    for (const key of [...this.#kept.keys()]) if (key.startsWith(`${caller}\n`)) this.#kept.delete(key)
  }

  get size (): number {
    return this.#kept.size
  }
}
