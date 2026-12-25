// The Chrome Web Store page can be open in any session a tab or an app's view runs in, and without the store preload its page
// reaches Electron's native `chrome.webstorePrivate`, which crashes the main process. Every session but the default one (which
// `startWebStore` fits) is therefore fitted as it is made. Tied to Electron.
import { app, session } from 'electron'
import type { Session } from 'electron'
import { forEachWebsiteSession } from '../sessions/website-sessions.js'

export function fitStoreInEverySession (fit: (target: Session) => Promise<void>): void {
  const fitted = new WeakSet<Session>([session.defaultSession])
  const cover = (target: Session): void => {
    if (fitted.has(target)) return
    fitted.add(target)
    fit(target).catch((error: unknown) => { console.error('[extensions] could not fit a session for the store page:', error) })
  }
  app.on('session-created', cover)
  // Website sessions made before this ran.
  forEachWebsiteSession(cover)
}
