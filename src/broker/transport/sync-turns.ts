// One synchronous file call at a time for each page. Such a call runs to its end on the main thread and no line can hold
// it back, so what bounds a page is that it stands still until it is answered. Only a message sent with `sendSync` does
// that: a page that gets past its preload can send thousands without waiting. So every answer carries a ticket nobody can
// guess, and the next call shows it: who waits for its answers always has it, and is never delayed or refused.
import { randomUUID } from 'node:crypto'

export interface SyncTurns {
  /**
   * Whether `ticket` is the one `sender` was given last, and the one it must show next. A page's first call has none: it
   * is told which, runs nothing, and is made again (../../preload/surface/orivon.ts).
   */
  take: (sender: object, ticket: unknown) => { readonly granted: boolean, readonly next: string }
}

export function createSyncTurns (): SyncTurns {
  const given = new WeakMap<object, string>()
  return {
    take (sender, ticket) {
      const current = given.get(sender)
      const granted = current !== undefined && ticket === current
      const next = granted || current === undefined ? randomUUID() : current
      given.set(sender, next)
      return { granted, next }
    }
  }
}
