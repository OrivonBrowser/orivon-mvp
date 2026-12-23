// The session of the pages a website shows inside its own (`web.embed`, ADR-0039) leaves by the way its embedder does.
// An installed app's embed session is one of its sessions, which `route-controller.ts` points; a website has no route of
// its own to point one with, and its way can come from its entry or from the tab showing it (ADR-0101). This says when its
// embed session is under another identity than the website's traffic takes, and has the controller move it. Electron-free:
// the sessions and pages are handed in.

import { SHARED_ORIGIN } from './profile-identity.js'

/** A page shown inside a website's own. */
export interface GuestPage { reload: () => void, close: () => void }

export interface GuestRouteDeps<Session extends object> {
  /** `RouteHub.guestIdentityOf`. */
  readonly identityOf: (origin: string) => string | undefined
  readonly isApp: (origin: string) => boolean
  /** Puts a session under an identity, or on a rule that reaches nothing (`RouteController.prepareGuest`). */
  readonly point: (identity: string | undefined, session: Session) => Promise<void>
  readonly pagesIn: (session: Session) => readonly GuestPage[]
}

export interface GuestRoutes<Session extends object> {
  /** Resolves once `session`, the embed session of `appOrigin`, leaves the way that website does now. A request waits on it, and is refused when it rejects. */
  follow: (appOrigin: string, session: Session) => Promise<void>
  /** A website's way may have changed: every embed session that no longer matches is moved, and its pages start again on the new way, or are closed where there is none. */
  moved: () => void
}

interface Pointed { readonly origin: string, identity: string | undefined, done: Promise<void>, failed: boolean }

export function createGuestRoutes<Session extends object> (deps: GuestRouteDeps<Session>): GuestRoutes<Session> {
  const sessions = new Map<Session, Pointed>()

  function change (session: Session, entry: Pointed, identity: string | undefined): Promise<void> {
    entry.identity = identity
    entry.failed = false
    const done = entry.done.catch(() => {}).then(async () => { await deps.point(identity, session) })
    entry.done = done
    // A session that could not be moved is tried again by the next request.
    done.catch(() => { if (entry.done === done) entry.failed = true })
    return done
  }

  return {
    follow: async (appOrigin, session) => {
      if (deps.isApp(appOrigin)) return
      const identity = deps.identityOf(appOrigin)
      let entry = sessions.get(session)
      if (entry === undefined) {
        // A session is the shared identity's from the moment it is made, which follows the browser's setting.
        entry = { origin: appOrigin, identity: SHARED_ORIGIN, done: Promise.resolve(), failed: false }
        sessions.set(session, entry)
      }
      await (entry.identity === identity && !entry.failed ? entry.done : change(session, entry, identity))
    },
    moved: () => {
      for (const [session, entry] of sessions) {
        if (deps.isApp(entry.origin)) continue
        const identity = deps.identityOf(entry.origin)
        if (identity === entry.identity) continue
        change(session, entry, identity).then(() => {
          for (const page of deps.pagesIn(session)) {
            if (identity === undefined) page.close()
            else page.reload()
          }
        }).catch((error: unknown) => { console.error('[route] could not move a shown page to the way of the website showing it:', error) })
      }
    }
  }
}
