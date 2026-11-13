// How many connections one front holds waiting for the name chain's answer. Each is a socket Chromium opened and a page waiting, so a page
// that adds and removes elements naming thousands of hosts cannot make a front hold more than this. Pure.

/** The connections one front holds waiting for the chain at once (*provisional*: Chromium keeps at most 32 sockets per proxy for a session, and a front serves a handful of sessions). */
export const MAX_ASKS_PER_FRONT = 128

export interface AskLimit {
  /** A place for one more waiting connection, and how to give it back (once; a second call does nothing); undefined when every place is taken. */
  readonly enter: () => (() => void) | undefined
}

export function createAskLimit (max: number = MAX_ASKS_PER_FRONT): AskLimit {
  let held = 0
  return {
    enter: () => {
      if (held >= max) return undefined
      held += 1
      let given = false
      return () => {
        if (given) return
        given = true
        held -= 1
      }
    }
  }
}
