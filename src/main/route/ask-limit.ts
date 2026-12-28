// How many connections a front, or an app's reach, holds waiting for the name chain's answer. Each is a socket Chromium opened (or a request an app made) and a
// page waiting, so a page that adds and removes elements naming thousands of hosts cannot make a front hold more than its share, and an app cannot hold more than its
// own. Each share is smaller than the walks the browser allows in all (`MAX_ASKS_IN_FLIGHT` in `../verifier/name-outcome-asker.ts`), so no front and no app can take every
// place from the others. Pure.

/** The connections one front holds waiting for the chain at once (*provisional*: Chromium keeps at most 32 sockets per proxy for a session, so a page of one session never meets it, and a front serves a handful of sessions). */
export const MAX_ASKS_PER_FRONT = 32

/** The requests one app's reach holds waiting for the chain at once, whatever tunnel they leave by (*provisional*: an app is one origin and an installed app may open several sockets for its own work, which a quarter of the walks in all leaves room for). */
export const MAX_ASKS_PER_APP = 16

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

export interface KeyedAskLimit {
  /** The places of the origin `key`, which are the same whenever it is asked for. */
  readonly of: (key: string) => AskLimit
  /** How many origins hold a place now. */
  readonly origins: () => number
}

/** The places of each origin apart: every origin holds at most `max`, and one that holds none is forgotten, so the table follows the origins waiting now and never grows with those that asked once. */
export function createKeyedAskLimit (max: number = MAX_ASKS_PER_APP): KeyedAskLimit {
  const held = new Map<string, number>()
  return {
    of: (key) => ({
      enter: () => {
        const now = held.get(key) ?? 0
        if (now >= max) return undefined
        held.set(key, now + 1)
        let given = false
        return () => {
          if (given) return
          given = true
          const left = (held.get(key) ?? 1) - 1
          if (left <= 0) held.delete(key)
          else held.set(key, left)
        }
      }
    }),
    origins: () => held.size
  }
}
