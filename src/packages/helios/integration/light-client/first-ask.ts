// The first beacon server asked by itself, beside whatever else is asked: no other request takes this one's place, so a server
// that begins late is told from one that gives nothing. An old finality update of another server is used only once this has
// told (`beacon-failover.ts`). It is waited for once: from then on a silent first server costs a request no more than the hedge.

import { unlessAborted } from '../../../../protocols/resolution/timing.js'

/** The pause between two such requests to a server that gave nothing: a slow one is heard of within three of Helios's polls, 12 s apart. */
export const ASK_AGAIN_MS = 30_000

export class FirstAsk {
  /** What is known: the server gives nothing, or it answers, however late. Undefined until one of the two was seen. */
  private silent: boolean | undefined
  private startedAt = Number.NEGATIVE_INFINITY
  private underWay = false
  /** Settles when the request under way has had the server's full time, or has ended before it. */
  private judged: Promise<void> = Promise.resolve()

  /**
   * `ask` rejects when nothing came, `signal` having fired included. `fullMs`: how long the server may be silent before an old
   * update is used in its place. `patienceMs`: how long the request itself goes on, so that one later than that is still heard.
   */
  constructor (private readonly ask: (signal: AbortSignal) => Promise<void>, private readonly fullMs: number, private readonly patienceMs: number) {}

  /** The server was silent: asks it by itself, unless that is under way or gave nothing a moment ago. */
  begin (): void {
    if (this.underWay || (this.silent !== undefined && performance.now() - this.startedAt < ASK_AGAIN_MS)) return
    this.underWay = true
    this.startedAt = performance.now()
    let judge: () => void = () => {}
    this.judged = new Promise((resolve) => { judge = resolve })
    const late = new AbortController()
    const full = setTimeout(() => { this.silent ??= true; judge() }, this.fullMs)
    const patience = setTimeout(() => { late.abort() }, this.patienceMs)
    const end = (silent: boolean): void => {
      clearTimeout(full)
      clearTimeout(patience)
      this.underWay = false
      this.silent = silent
      judge()
    }
    // orivon:floating-ok -- both ends are handled
    void this.ask(late.signal).then(() => { end(false) }, () => { end(true) })
  }

  /** The server answered another request: one that was given up on has its full time again at its next silence. */
  heard (): void {
    if (this.silent === true) this.silent = undefined
  }

  /** Whether the silent server has had its full time and gave nothing, waiting for that where it is not known yet. */
  async givesNothing (signal: AbortSignal): Promise<boolean> {
    this.begin()
    if (this.silent === undefined) await unlessAborted(this.judged, signal)
    return this.silent === true
  }
}
