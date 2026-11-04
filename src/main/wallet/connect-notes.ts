// What a compatibility shim adds to the question it asks on a page's behalf: the other purposes of a code that the page asked for, so
// the question names every address the answer will carry (sats-connect's `ordinals` beside `payment`). Only the shim notes them, only
// for the duration of its own ask, and the question reads them; a page never writes one, and a note changes no grant.

export interface ConnectNotes {
  /** Notes that the question for `principal` and `code` also names `purposes`. Returns the end of the note. */
  readonly note: (principal: string, code: string, purposes: readonly string[]) => () => void
  /** The purposes noted for `principal` and `code` now. */
  readonly purposes: (principal: string, code: string) => readonly string[]
}

export function createConnectNotes (): ConnectNotes {
  // Two tabs of one site may each be asking, so a purpose is held by a count, not a flag.
  const held = new Map<string, Map<string, number>>()
  const keyOf = (principal: string, code: string): string => `${principal}\n${code}`
  return {
    note (principal, code, purposes) {
      const key = keyOf(principal, code)
      const counts = held.get(key) ?? new Map<string, number>()
      held.set(key, counts)
      for (const purpose of purposes) counts.set(purpose, (counts.get(purpose) ?? 0) + 1)
      let ended = false
      return () => {
        if (ended) return
        ended = true
        for (const purpose of purposes) {
          const left = (counts.get(purpose) ?? 1) - 1
          if (left <= 0) counts.delete(purpose)
          else counts.set(purpose, left)
        }
        if (counts.size === 0 && held.get(key) === counts) held.delete(key)
      }
    },
    purposes: (principal, code) => [...(held.get(keyOf(principal, code))?.keys() ?? [])]
  }
}
