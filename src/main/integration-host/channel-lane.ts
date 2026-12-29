// How many of a channel's places a call may take, and how many an integration is handed at once, by whether the call serves a page the person asked to open. No Electron.
import type { CallLane } from '../../standards/call-context.js'

/**
 * Of the channel's places, the ones only a call that serves a page the person asked to open may take: the calls a site makes through the
 * integration, and the lookups a page's own files cause, stop at the rest, so neither can leave the person's page without a place.
 * Provisional: it follows `PAGE_LANE_IN_FLIGHT` of the router, and a measured count of a busy resolver's open calls would settle it.
 */
export const PAGE_LANE_ROOM = 8

/** The calls that may be in flight on a channel of `limit` places before a call in `lane` is refused. `InboundCall.lane` is read here and never sent to the integration. */
export function placesFor (lane: CallLane | undefined, limit: number): number {
  return lane === 'page' ? limit : limit - PAGE_LANE_ROOM
}

/**
 * How many calls that serve anything but a page the person asked to open an integration that says no number is handed at once: the rest
 * wait in main, oldest first. An integration that answers one call at a time serves the page's call after at most this many, never after
 * every call a site already made; one that answers more side by side says so itself (`PostingWindow.answers`). Provisional: a measured
 * count of a busy resolver's open calls would settle it.
 */
export const OTHER_LANE_WINDOW = 8

/** One call's place in the window: held in main until the integration may be handed it. */
export interface Turn {
  /** Posts the call now when the window has room for it, else when a place frees. `drop` ends it if the window closes first. */
  readonly start: (post: () => void, drop: (error: unknown) => void) => void
  /** Whether the call was posted. */
  readonly posted: () => boolean
  /** The call ended in any way: a waiting call leaves the queue and is never posted, a posted one gives its place to the oldest waiting call. False when it had ended already. */
  readonly end: () => boolean
}

export interface PostingWindow {
  readonly turn: (lane: CallLane | undefined) => Turn
  /** The integration says it answers `atOnce` calls side by side: the window is the largest number it gave from now on. */
  readonly answers: (atOnce: number) => void
  /** The calls held in main, each of which still takes one of the channel's places. */
  readonly waiting: () => number
  /** Ends every waiting call with `error`. */
  readonly close: (error: unknown) => void
}

interface Entry {
  readonly counts: boolean
  posted: boolean
  ended: boolean
  post: () => void
  drop: (error: unknown) => void
}

/** The window of calls an integration is handed at once that serve anything but a page the person opened, `size` until the integration says a number. A call that serves one is never held. */
export function createPostingWindow (size: number = OTHER_LANE_WINDOW): PostingWindow {
  const queue: Entry[] = []
  let handed = 0
  let given: number | undefined

  const hasRoom = (): boolean => handed < (given ?? size)
  const take = (entry: Entry): void => {
    handed += 1
    entry.posted = true
    entry.post()
  }
  const fill = (): void => {
    while (hasRoom()) {
      const entry = queue.shift()
      if (entry === undefined) return
      take(entry)
    }
  }

  return {
    waiting: () => queue.length,
    answers (atOnce) {
      given = Math.max(given ?? 0, atOnce)
      fill()
    },
    close (error) {
      for (const entry of [...queue]) entry.drop(error)
    },
    turn (lane) {
      const entry: Entry = { counts: lane !== 'page', posted: false, ended: false, post: () => {}, drop: () => {} }
      return {
        posted: () => entry.posted,
        start (post, drop) {
          entry.post = post
          entry.drop = drop
          if (!entry.counts) {
            entry.posted = true
            post()
          } else if (hasRoom()) take(entry)
          else queue.push(entry)
        },
        end () {
          if (entry.ended) return false
          entry.ended = true
          if (!entry.posted) {
            const at = queue.indexOf(entry)
            if (at >= 0) queue.splice(at, 1)
          } else if (entry.counts) {
            handed -= 1
            fill()
          }
          return true
        }
      }
    }
  }
}
