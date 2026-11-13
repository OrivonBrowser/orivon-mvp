// A front that must be listening for the browser to work, kept so: started once however many callers ask, tried again by itself with longer
// waits when it cannot listen, and closed when disposed, even one that finished starting meanwhile. The name front and the bridge are both this.
// Electron-free over the calls it is handed.

/** How soon a front tries again after it could not start, and the longest wait between tries. */
export const START_RETRY_MS = 1_000
export const START_RETRY_MAX_MS = 30_000

export interface ListeningFront<Front extends { readonly close: () => Promise<void> }> {
  /** The front while it listens. */
  readonly current: () => Front | undefined
  /** Starts it. Rejects when it cannot listen, and tries again by itself, with longer waits between tries, until it does or it is disposed. Starts only once while it listens. */
  readonly start: () => Promise<void>
  /** Closes it, and every start still under way as it ends; a later `start` starts it again. */
  readonly dispose: () => Promise<void>
}

export function keepListening<Front extends { readonly close: () => Promise<void> }> (startOnce: () => Promise<Front>): ListeningFront<Front> {
  let front: Front | undefined
  let listening: Promise<Front> | undefined
  // Moves when it is disposed, so a start that was still under way then closes the front it made instead of leaving it listening.
  let generation = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let retryAfterMs = START_RETRY_MS
  const start = async (): Promise<void> => {
    const mine = generation
    listening ??= startOnce()
    const attempt = listening
    let started: Front
    try {
      started = await attempt
    } catch (error) {
      if (listening === attempt) listening = undefined
      if (mine === generation && retry === undefined) {
        retry = setTimeout(() => { retry = undefined; start().catch(() => {}) }, retryAfterMs)
        retry.unref()
        retryAfterMs = Math.min(retryAfterMs * 2, START_RETRY_MAX_MS)
      }
      throw error
    }
    if (mine !== generation) {
      await started.close()
      return
    }
    retryAfterMs = START_RETRY_MS
    front = started
  }
  return {
    current: () => front,
    start,
    dispose: async () => {
      generation += 1
      if (retry !== undefined) clearTimeout(retry)
      retry = undefined
      retryAfterMs = START_RETRY_MS
      const closing = front
      const pending = listening
      front = undefined
      listening = undefined
      // A start still under way ends in a closed generation, which closes the front it made; closing a front twice is harmless.
      await Promise.all([closing?.close(), pending?.then(async (started) => { await started.close() }, () => {})])
    }
  }
}
