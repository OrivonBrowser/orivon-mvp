// What the certificate check can say about a failure it did not give. The network service keeps the verdict for a certificate and a host
// (up to 30 minutes) and does not ask the check again, and no call of Electron 44 forgets it: setting the check anew, closing connections and
// clearing the caches and the SSL config were each tried and none made it ask again. So after the table moves, a host the check would now
// judge another way can still fail on the verdict it was given before, and the person is told that rather than a bare certificate error.
// Electron-free.

import { NAME_ROUTER } from '../../protocols/name-router.js'
import type { NameRouter } from '../../protocols/name-router.js'

/** The hosts remembered at most; the oldest is dropped first. */
export const MAX_REMEMBERED_HOSTS = 2048

export interface VerdictMemory {
  /** The check ran for a connection to `host`: the verdict of that connection is fresh. */
  readonly consulted: (host: string) => void
  /**
   * Whether a load of `host` that began at `since` and failed on its certificate may have failed on a verdict the network service kept: the check
   * did not run for it, and the name table moved after the check last ran for the host. False for a host the check never ran for.
   */
  readonly mayBeKept: (host: string, since: number) => boolean
}

export function createVerdictMemory (router: Pick<NameRouter, 'onChange'>, now: () => number = Date.now): VerdictMemory {
  let moves = 0
  router.onChange(() => { moves += 1 })
  const last = new Map<string, { readonly at: number, readonly moves: number }>()
  return {
    consulted: (host) => {
      const key = host.toLowerCase()
      last.delete(key)
      last.set(key, { at: now(), moves })
      if (last.size > MAX_REMEMBERED_HOSTS) for (const oldest of last.keys()) { last.delete(oldest); break }
    },
    mayBeKept: (host, since) => {
      const seen = last.get(host.toLowerCase())
      return seen !== undefined && seen.at < since && seen.moves !== moves
    }
  }
}

/** The browser's own: what a failed load asks to learn whether the verdict it failed on was one the check gave before the table moved. */
export const VERDICT_MEMORY: VerdictMemory = createVerdictMemory(NAME_ROUTER)
