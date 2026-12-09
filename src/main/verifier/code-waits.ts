// The waits on a standard code that the verifier host reports (a test build's fixture name is held inside its own process, where the standards
// router cannot see the call), recorded in the call tracker as the calls they stand for.

import type { CallTicket, CallTracker } from '../standards/call-tracker.js'

/** The most waits held at once: a host that reports more than this without ending any is not honest, and the rest are not recorded. */
export const MAX_OPEN_WAITS = 64

export interface CodeWait {
  readonly id: number
  readonly code: string
  readonly onBehalfOf: string
  readonly state: 'start' | 'end'
}

export interface CodeWaitDeps {
  /** The tracker of the standards service; undefined until it exists. */
  readonly tracker: () => CallTracker | undefined
  /** The module's wait words, which complete "Asking ..."; undefined for a code no module defines. */
  readonly waitWords: (code: string) => string | undefined
}

export interface CodeWaits {
  /** A wait began or ended. An end for a wait never recorded, and a second start of one, change nothing. */
  note (wait: CodeWait): void
  /** The host that reported them is gone: nothing it was waiting on is still waited for. */
  clear (): void
}

export function createCodeWaits ({ tracker, waitWords }: CodeWaitDeps): CodeWaits {
  const open = new Map<number, CallTicket>()
  return {
    note (wait) {
      if (wait.state === 'end') {
        open.get(wait.id)?.end()
        open.delete(wait.id)
        return
      }
      const calls = tracker()
      const words = waitWords(wait.code)
      if (calls === undefined || words === undefined || open.has(wait.id) || open.size >= MAX_OPEN_WAITS) return
      open.set(wait.id, calls.recordExternal({ caller: 'internal:verifier', onBehalfOf: wait.onBehalfOf, code: wait.code, waitWords: words }))
    },
    clear () {
      for (const ticket of open.values()) ticket.end()
      open.clear()
    }
  }
}
