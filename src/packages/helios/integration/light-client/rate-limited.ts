// A server that says it is asked too often, with no other server to give the answer, is waited for and asked again, one
// waiting request at a time: ChainSafe takes a full block about once in five seconds from one address and says so with no
// `Retry-After`, while a light client's start asks for several at once and fails on the first it is refused.

import { unlessAborted } from '../../../../protocols/resolution/timing.js'

/** How long one request goes on asking a server that says it is asked too often. */
export const RATE_WAIT_MS = 30_000
/** What a request still has when its turn comes late, so that it is asked more than once: two pauses and a limit's few seconds. */
export const TURN_WAIT_MS = 10_000
/** The longest pause before one more try of a server that is asked too often, with an answer in hand that will do: what a silent one is given. */
export const ONE_MORE_WAIT_MS = 5_000
const FIRST_PAUSE_MS = 1_000
const LONGEST_PAUSE_MS = 5_000

/** The pause before asking again: what the server named, or one growing with each refusal. */
export function pauseBefore (retryAfterMs: number | undefined, refusals: number): number {
  return Math.max(FIRST_PAUSE_MS, retryAfterMs ?? Math.min(FIRST_PAUSE_MS * 2 ** refusals, LONGEST_PAUSE_MS))
}

/** What a server's limit is taken to count: the address asked, without the slot or block it names. */
export function limitedAs (address: string): string {
  return address.split('?')[0]!.replace(/\/(\d+|0x[0-9a-fA-F]+)(?=\/|$)/g, '')
}

/** One piece of work at a time for each key, in the order it came. */
export class Turns {
  private readonly tails = new Map<string, Promise<void>>()

  /** Whether anything is waiting for `key`. */
  busy (key: string): boolean {
    return this.tails.has(key)
  }

  /** Resolves once nothing is waiting for `key`. */
  async clear (key: string): Promise<void> {
    await this.tails.get(key)
  }

  async take<T> (key: string, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const before = this.tails.get(key) ?? Promise.resolve()
    let done = (): void => {}
    const mine = new Promise<void>((resolve) => { done = resolve })
    const tail = before.then(async () => await mine)
    this.tails.set(key, tail)
    tail.then(() => { if (this.tails.get(key) === tail) this.tails.delete(key) }, () => {})
    try {
      await unlessAborted(before, signal)
      return await work()
    } finally {
      done()
    }
  }
}
