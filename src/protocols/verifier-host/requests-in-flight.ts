// The requests the shell has asked of the host and not had an answer to, so the shell can take one back: a request whose
// caller gave up or ran out of time is told to stop. Its reply still goes out when the work ends, because that is how the
// shell learns the work has stopped; a request that has ended is not found, which makes a late cancel harmless.

import type { FromHost } from './protocol.js'

/** The text of anything thrown, for a reply that says why a request failed. */
export function errorText (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class RequestsInFlight {
  private readonly running = new Map<number, AbortController>()

  /** Runs `work` for request `id` with the signal its cancel fires, and posts its outcome as the reply. */
  serve (id: number, work: (signal: AbortSignal) => Promise<unknown>, post: (message: FromHost) => void): void {
    const controller = new AbortController()
    this.running.set(id, controller)
    void (async () => {
      let reply: FromHost
      try {
        reply = { type: 'reply', id, ok: true, value: await work(controller.signal) }
      } catch (error) {
        reply = { type: 'reply', id, ok: false, message: errorText(error) }
      } finally {
        if (this.running.get(id) === controller) this.running.delete(id)
      }
      post(reply)
    })()
  }

  /** The shell no longer wants the answer to request `id`: its work is told to stop. A request that has ended, or that was never made, is left alone. */
  cancel (id: number): void {
    this.running.get(id)?.abort()
    this.running.delete(id)
  }
}
