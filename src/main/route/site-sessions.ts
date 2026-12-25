// The two profile sessions websites with an entry of their own run in (`site-partition.ts`). A view is made in one the
// moment a tab needs it, so the session is held shut until its front is running (the tunnel profile) or the session is
// confirmed on the system's proxy (the direct profile): a request made in the first moments waits rather than going out
// on the wrong route. Electron-free over the parts it drives.

import type { Session } from 'electron'
import { clearOriginData } from '../privacy/origin-data.js'
import { profileOrigin } from './route-hub.js'
import { profileOfPartition } from './site-partition.js'
import type { Profile } from './site-partition.js'
import type { RouteController, RouteSession } from './route-controller.js'

/** What a profile's session is cleaned with when the person removes a website's storage. */
export type SiteSession = RouteSession & Pick<Session, 'clearData' | 'cookies'>

export interface SiteSessionsDeps {
  readonly controller: Pick<RouteController, 'prepareSite' | 'confineSite'>
  readonly sessionFor: (partition: string) => SiteSession
  /** The host rules the session reaches without the proxy besides this machine (the names the verifier answers for). */
  readonly bypass: () => string
  /**
   * Holds every request of `session` until `current()` resolves, and refuses them all while it rejects. `current` is read
   * again whenever the returned function is called, which is when a new attempt replaced it.
   */
  readonly hold: (session: SiteSession, current: () => Promise<void>) => () => void
  /** Fits the session with what every session a website runs in carries: the privacy settings, the content blocks, the verifier's stamps. Throws when any of it could not be installed. A promise it returns is waited for before the session's requests go on. */
  readonly fit: (session: SiteSession, profile: Profile, partition: string) => Promise<void> | void
  /**
   * Makes the session ready for the person's extensions (`persistable`: Electron can load them there; `partition` names the profile
   * session): the part that must exist before a view is made in it, so it is synchronous. Throws nothing the caller need handle.
   */
  readonly prepare?: (session: SiteSession, persistable: boolean, partition: string) => void
  /**
   * The person's extensions on in the session: the promise to wait for until they are loaded, or undefined when there is nothing
   * to wait for. Asked for when the session is made and again before each view made in it, because the direct profile's are taken
   * away while no website is open there. Never rejects: what cannot be loaded is logged.
   */
  readonly wake?: (session: SiteSession) => Promise<void> | undefined
}

export interface SiteSessions {
  /**
   * Makes the session ready for a view about to be made in `partition`; synchronous, and never throws: a session that cannot
   * be made ready refuses everything, and is tried again the next time a view is made in it. `wake` false is for a request made
   * in the session with no view: it is held on its route like any, and the extensions are neither loaded nor waited for.
   */
  ensure: (partition: string, wake: boolean) => void
  /** The names of the profile sessions made ready (or tried) in this run: a session not among them does not exist yet. */
  made: () => string[]
  /** Clears what a website stored in the profile session named `partition` (cookies, storage, cache), and nothing of any other website. */
  removeStorage: (partition: string, origin: string) => Promise<void>
}

interface Entry {
  /** What the session's requests wait for: the attempt to make it ready, then each wake of the extensions. */
  current: Promise<void>
  /** The attempt to make the session ready, and whether it has ended in success. */
  attempt: Promise<void>
  ready: boolean
  failed: boolean
  /** Whether a view is waiting on this attempt, so that it ends by loading the extensions. */
  wanted: { wake: boolean }
  watch: () => void
}

export function createSiteSessions (deps: SiteSessionsDeps): SiteSessions {
  const entries = new Map<string, Entry>()

  return {
    ensure: (partition, wake) => {
      const entry = entries.get(partition)
      if (entry !== undefined && !entry.failed) {
        const session = deps.sessionFor(partition)
        // Only a session that is ready is woken: one still being made loads its extensions itself, once its route is held.
        if (!entry.ready) {
          if (wake) entry.wanted.wake = true
          return
        }
        // Asked again, harmlessly: a session made ready before the extensions subsystem started was not prepared for them then.
        deps.prepare?.(session, partition.startsWith('persist:'), partition)
        if (!wake) return
        // Ready: its extensions are put back when they were taken away, and its requests wait for that and no longer.
        const waking = deps.wake?.(session)
        if (waking !== undefined) {
          entry.current = entry.attempt.then(async () => { await waking })
          entry.current.then(() => {}, () => {})
          entry.watch()
        }
        return
      }
      const profile = profileOfPartition(partition)
      const session = deps.sessionFor(partition)
      const wanted = { wake }
      const attempt = (async () => {
        // A session name that is not a profile's: nothing says whose front it belongs to.
        if (profile === undefined) throw new Error('a view was made in a website session this process did not name')
        const fitted = deps.fit(session, profile, partition)
        deps.prepare?.(session, partition.startsWith('persist:'), partition)
        await deps.controller.prepareSite(profileOrigin(profile), session, deps.bypass())
        // What the session must hold before its first request (the cookies the person's normal browsing has, when they asked for the same accounts).
        await fitted
        // The extensions load after the session is held on its route, never before: they make requests of their own. Electron loads none in a session kept in memory only, which is where a plain-http website lives.
        if (wanted.wake) await deps.wake?.(session)
      })().catch(async (error: unknown) => {
        console.error('[route] could not point a website\'s session at its route:', error)
        await deps.controller.confineSite(session)
        throw error
      })
      const fresh: Entry = entry ?? { current: attempt, attempt, ready: false, failed: false, wanted, watch: () => {} }
      fresh.current = attempt
      fresh.attempt = attempt
      fresh.wanted = wanted
      fresh.ready = false
      fresh.failed = false
      attempt.then(() => { if (fresh.attempt === attempt) fresh.ready = true }, () => { if (fresh.attempt === attempt) fresh.failed = true })
      if (entry === undefined) {
        entries.set(partition, fresh)
        fresh.watch = deps.hold(session, () => fresh.current)
      } else {
        fresh.watch()
      }
    },
    made: () => [...entries.keys()],
    removeStorage: async (partition, origin) => {
      await clearOriginData(deps.sessionFor(partition), origin)
    }
  }
}
