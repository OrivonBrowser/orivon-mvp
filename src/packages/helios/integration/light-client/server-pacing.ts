// How many requests one execution server is asked at once. A server that has not rate limited is asked as many as the light
// client sends; once it has, it is asked fewer: the limit is halved by a rate limit and grows by one for every `limit` good
// answers, so requests settle at the rate the server allows instead of all arriving the moment its cooldown ends.

import { Slots } from '../../../../protocols/resolution/slots.js'

/** Where the growth ends and the server is no longer held to a limit: past this the light client's own load is what it was before the rate limit. */
const UNHELD_AT = 32

/** What one turn at a server tells its pacing about the answer. */
export interface Turn {
  /** The server answered with a rate limit. */
  readonly rateLimited: () => void
  /** The server gave a usable answer. */
  readonly answered: () => void
}

export class ServerPacing {
  private readonly slots = new Slots(Infinity)
  private limit = Infinity
  private running = 0
  /** Counts the times the limit fell: a rate limit answering a request that began under an earlier limit says nothing of this one. */
  private epoch = 0
  private good = 0

  /** Runs `task` once the server has room for it; `signal` aborting gives up a request still waiting, with its reason. */
  async run<T> (task: (turn: Turn) => Promise<T>, signal: AbortSignal): Promise<T> {
    return await this.slots.run(async () => {
      const began = this.epoch
      this.running++
      try {
        return await task({ rateLimited: () => { this.fall(began) }, answered: () => { this.rise() } })
      } finally {
        this.running--
      }
    }, signal)
  }

  /** The most requests the server is asked at once now, unbounded until it has rate limited. */
  get allowed (): number {
    return this.limit
  }

  private fall (began: number): void {
    if (began !== this.epoch) return
    this.epoch++
    this.good = 0
    this.limit = Math.max(1, Math.floor(Math.min(this.limit, this.running) / 2))
    this.slots.setLimit(this.limit)
  }

  private rise (): void {
    if (this.limit === Infinity || ++this.good < this.limit) return
    this.good = 0
    this.limit = this.limit + 1 >= UNHELD_AT ? Infinity : this.limit + 1
    this.slots.setLimit(this.limit)
  }
}
